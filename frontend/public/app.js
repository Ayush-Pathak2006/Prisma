import "./wave.js";

const $ = (selector) => document.querySelector(selector);
const screens = {
  playground: ["Playground", "POST", "/v1/chat/completions"],
  usage: ["Usage", "GET", "/v1/usage"],
  traces: ["Traces", "GET", "/v1/requests/{id}"],
};

const storedKeyName = "prisma.virtualKey";
const virtualKeyPattern = /^prisma_vk_[A-Za-z0-9_-]{43}$/;
let virtualKey = readRememberedKey();
let currentPage = "playground";
let result = null;
let format = "text";
let sending = false;
let summary;
let noticeTimeout;

function readRememberedKey() {
  try {
    const key = sessionStorage.getItem(storedKeyName);
    return virtualKeyPattern.test(key) ? key : "";
  } catch {
    return "";
  }
}

function rememberKey(key) {
  try {
    if (key) sessionStorage.setItem(storedKeyName, key);
    else sessionStorage.removeItem(storedKeyName);
  } catch {
    // The connected key still works in memory when storage is blocked.
  }
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function notify(text) {
  clearTimeout(noticeTimeout);
  $("#notice").textContent = text;
  noticeTimeout = setTimeout(() => {
    $("#notice").textContent = "";
  }, 2800);
}

async function copy(value, button) {
  try {
    await navigator.clipboard.writeText(value);
    if (button.closest("dialog")) {
      button.querySelector("span").textContent = "Copied";
      setTimeout(() => {
        button.querySelector("span").textContent = "Copy command";
      }, 1600);
    } else {
      notify("Copied to clipboard");
    }
  } catch {
    if (button.closest("dialog")) {
      const range = document.createRange();
      range.selectNodeContents($("#command"));
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    } else {
      notify("Copy unavailable. Select the text to copy it.");
    }
  }
}

// FBIL reference rate published by RBI on 15 December 2026.
const rupeesPerDollar = 92.213;
const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 6,
});
function money(amount) {
  if (amount == null) return "?";
  const converted = Number(amount) * rupeesPerDollar;
  return converted > 0 && converted < 0.000001
    ? "< " + inr.format(0.000001)
    : inr.format(converted);
}
const count = (value) =>
  value == null ? "—" : BigInt(value).toLocaleString("en-US");
const time = (ms) => (ms >= 1000 ? (ms / 1000).toFixed(2) + " s" : ms + " ms");
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

async function call(path, key, body) {
  const headers = { Accept: "application/json" };
  if (key) headers.Authorization = "Bearer " + key;
  if (body) headers["Content-Type"] = "application/json";
  const start = performance.now();
  try {
    const response = await fetch(path, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(65000),
    });
    const payload = await response.json();
    const requestId = response.headers.get("X-Request-Id");
    return {
      status: response.status,
      body: payload,
      requestId: uuid.test(requestId) ? requestId : null,
      latency: Math.round(performance.now() - start),
    };
  } catch {
    return {
      status: 0,
      body: {
        error: {
          message:
            "Could not reach Prisma. Check your connection and gateway status.",
        },
      },
    };
  }
}

async function checkHealth() {
  const button = $(".health");
  if (button.getAttribute("aria-busy") === "true") return;
  button.setAttribute("aria-busy", "true");
  button.classList.remove("online", "offline");
  $("#health").textContent = "Checking gateway…";
  const response = await call("/health");
  const ready = response.status === 200 && response.body.status === "ok";
  button.classList.add(ready ? "online" : "offline");
  $("#health").textContent = ready ? "Gateway online" : "Gateway unavailable";
  button.removeAttribute("aria-busy");
}

function route() {
  const fragment = location.hash.slice(1);
  currentPage = Object.hasOwn(screens, fragment) ? fragment : "playground";
  const [title, method, path] = screens[currentPage];
  document.title = title + " · Prisma";
  $("h1").textContent = title;
  $("#method").textContent = method;
  $("#path").textContent = path;
  for (const screen of Object.keys(screens)) {
    const active = screen === currentPage;
    $("#" + screen).hidden = !active;
    const link = document.querySelector('nav a[href="#' + screen + '"]');
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (currentPage === "usage") loadUsage();
  if (currentPage === "traces") showTraces();
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", route);
$("#copy-url").onclick = (event) =>
  copy(location.origin + screens[currentPage][2], event.currentTarget);
for (const close of document.querySelectorAll(".close")) {
  close.onclick = () => close.closest("dialog").close();
}

const keyDialog = $("#key-dialog");
function connect() {
  $("#disconnect").hidden = !virtualKey;
  $("#key-title").lastChild.textContent = virtualKey
    ? "Manage virtual key"
    : "Connect virtual key";
  $("#verify-key").textContent = virtualKey ? "Replace key" : "Connect key";
  $("#key-error").textContent = "";
  keyDialog.showModal();
}

function setKey(key, usage) {
  const replacingKey = Boolean(virtualKey);
  virtualKey = key;
  rememberKey(key);
  usageLoad++;
  traceLoad++;
  historyLoad++;
  summary = usage;
  renderBudget(summary?.requestBudget);
  result = null;
  if (replacingKey) {
    $("#request").reset();
    $("#system").open = false;
    updatePrompt();
  }
  $("#request-id").value = "";
  $("#recent").replaceChildren();
  $("#history-info").textContent = "";
  $("#trace").replaceChildren();
  $("#breakdown").replaceChildren();
  $("#refresh").disabled = false;
  $("#totals").hidden = true;
  $("#completed").textContent = "";
  $("#sum-tokens").textContent = "";
  $("#sum-cost").textContent = "";
  $("#usage-info").textContent = "";
  $("#command").textContent = "";
  $("#connect span").textContent = key ? "Key connected" : "Connect key";
  keyDialog.close();
  renderResponse("text");
  if (currentPage === "usage") showUsage();
  if (currentPage === "traces") showTraces();
}

$("#connect").onclick = connect;
$("#disconnect").onclick = () => setKey("");
keyDialog.onclose = () => {
  $("#virtual-key").value = "";
  $("#verify-key").disabled = false;
};
$("#key-form").onsubmit = async (event) => {
  event.preventDefault();
  const candidate = $("#virtual-key").value.trim();
  if (!virtualKeyPattern.test(candidate)) {
    $("#key-error").textContent =
      "Enter a virtual key beginning with prisma_vk_.";
    return;
  }
  $("#verify-key").disabled = true;
  $("#key-error").textContent = "Checking key…";
  const response = await call("/v1/usage", candidate);
  if (!keyDialog.open || $("#virtual-key").value.trim() !== candidate) {
    $("#verify-key").disabled = false;
    $("#key-error").textContent = "";
    return;
  }
  if (response.status !== 200) {
    $("#verify-key").disabled = false;
    $("#key-error").textContent =
      response.status === 401
        ? "This key is invalid or has been revoked."
        : "Could not verify the key. Check the gateway and try again.";
    return;
  }
  setKey(candidate, response.body);
  notify("Virtual key connected");
};

function requestBody() {
  const messages = [];
  const system = $("#instruction").value.trim();
  if (system) messages.push({ role: "system", content: system });
  messages.push({ role: "user", content: $("#prompt").value.trim() });
  return {
    model: "prisma-default",
    messages,
    max_tokens: $("#max-tokens").valueAsNumber,
  };
}
function updatePrompt() {
  const field = $("#prompt");
  field.setCustomValidity(field.value.trim() ? "" : "Enter a prompt.");
  $("#characters").textContent = count(field.value.length) + " / 8,000";
}
$("#prompt").oninput = updatePrompt;
$("#examples").onchange = (event) => {
  $("#prompt").value = event.target.value;
  event.target.selectedIndex = 0;
  updatePrompt();
  $("#prompt").focus();
};

$("#curl").onclick = () => {
  if (!$("#request").reportValidity()) return;
  const json = JSON.stringify(requestBody()).replaceAll("'", "'\\''");
  $("#command").textContent = [
    "curl -sS " + location.origin + "/v1/chat/completions",
    '  -H "Authorization: Bearer $PRISMA_VIRTUAL_KEY"',
    "  -H 'Content-Type: application/json'",
    "  -d '" + json + "'",
  ].join(" \\\n");
  $("#curl-dialog").showModal();
};
$("#copy-command").onclick = (event) =>
  copy($("#command").textContent, event.currentTarget);

function rows(entries) {
  const list = element("dl", "", "rows");
  for (const [label, value] of entries) {
    const row = document.createElement("div");
    row.append(element("dt", label), element("dd", value ?? "—"));
    list.append(row);
  }
  return list;
}

function traceDetail(container, trace) {
  container.replaceChildren();
  for (const attempt of trace.attempts) {
    const row = element("div", "", "attempt");
    const outcome = [attempt.outcome, attempt.errorCode, attempt.upstreamStatus]
      .filter(Boolean)
      .join(" · ");
    row.append(
      element("strong", "Attempt " + attempt.attemptNumber),
      element("span", outcome),
      element("span", time(attempt.durationMs)),
    );
    container.append(row);
  }
  const entries = [
    ["Request ID", trace.requestId],
    ["Model", trace.respondingModel ?? trace.requestedModel],
    ["Status", trace.status],
    [
      "Input / output tokens",
      count(trace.usage.inputTokens) + " / " + count(trace.usage.outputTokens),
    ],
    ["Estimated cost (INR)", money(trace.usage.estimatedCostUsd)],
  ];
  if (trace.createdAt)
    entries.push(["Admitted", new Date(trace.createdAt).toLocaleString()]);
  container.append(rows(entries));
}

function responseText() {
  return (
    result.body.choices?.[0].message.content ??
    result.body.error?.message ??
    "No text returned."
  );
}

function renderBudget(budget) {
  const label = $("#request-budget");
  label.hidden = !budget;
  label.textContent = budget
    ? `Prisma virtual key · ${count(budget.used)} of ${count(budget.limit)} requests used`
    : "";
}

function renderResponse(nextFormat) {
  format = nextFormat;
  const out = $("#output");
  const status = $("#result-state");
  const success = result?.status === 200;
  status.classList.toggle("failed", Boolean(result) && !success);
  status.textContent = result
    ? success
      ? "200 OK"
      : result.body.error?.code === "budget_exhausted"
        ? "429 · Prisma key limit"
        : (result.status || "Network") + " error"
    : "";
  $("#latency").textContent =
    result?.latency == null ? "—" : time(result.latency);
  $("#tokens").textContent = count(result?.body.usage?.total_tokens);
  $("#cost").textContent = money(result?.trace?.usage.estimatedCostUsd);
  for (const tab of document.querySelectorAll("[data-format]")) {
    tab.setAttribute("aria-pressed", String(tab.dataset.format === format));
  }
  $("#copy-result").hidden = !result || (format === "trace" && !result.trace);
  out.className = result ? format : "empty";
  if (!result) {
    out.textContent = sending
      ? "Waiting for the gateway…"
      : virtualKey
        ? "Send a request to see its response here."
        : "Connect a virtual key to see live responses.";
  } else if (format === "text") {
    out.textContent = responseText();
  } else if (format === "json") {
    out.textContent = JSON.stringify(result.body, null, 2);
  } else if (result.trace) {
    traceDetail(out, result.trace);
  } else if (result.requestId) {
    out.textContent = result.traceError
      ? "Trace unavailable. Look up this request ID in Traces: " +
        result.requestId
      : "Loading trace…";
  } else {
    out.textContent =
      result.status === 429
        ? "The gateway blocked this request before contacting the provider. No trace was created."
        : "No request ID was returned for this call.";
  }
  out.scrollTop = 0;
}

for (const tab of document.querySelectorAll("[data-format]")) {
  tab.onclick = () => renderResponse(tab.dataset.format);
}
$("#copy-result").onclick = (event) => {
  const value =
    format === "text"
      ? responseText()
      : JSON.stringify(
          format === "trace" ? result.trace : result.body,
          null,
          2,
        );
  copy(value, event.currentTarget);
};

function toggleBusy(busy) {
  sending = busy;
  for (const control of $("#request").elements) control.disabled = busy;
  $("#connect").disabled = busy;
  $("#send span").textContent = busy ? "Sending…" : "Send request";
  $("#response").setAttribute("aria-busy", String(busy));
}

$("#request").onsubmit = async (event) => {
  event.preventDefault();
  if (sending) return;
  if (!virtualKey) return connect();
  const body = requestBody();
  toggleBusy(true);
  result = null;
  renderResponse("text");
  if (matchMedia("(max-width: 830px)").matches) {
    $("#response").scrollIntoView({ block: "start" });
  }
  try {
    result = await call("/v1/chat/completions", virtualKey, body);
    if (result.body.error?.requestBudget)
      renderBudget(result.body.error.requestBudget);
    renderResponse(format);
    if (result.requestId) {
      const trace = await call("/v1/requests/" + result.requestId, virtualKey);
      if (trace.status === 200) result.trace = trace.body;
      else result.traceError = true;
      if (currentPage === "traces") showTraces();
    }
    loadUsage();
  } finally {
    toggleBusy(false);
    renderResponse(format);
  }
};
if (/Mac|iPhone|iPad/.test(navigator.platform))
  $("#modifier").textContent = "⌘";
document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
  if (currentPage !== "playground" || $("dialog[open]") || sending) return;
  event.preventDefault();
  $("#request").requestSubmit();
});

function showUsage() {
  const data = summary;
  $("#refresh").hidden = !virtualKey;
  $("#refresh").disabled = false;
  $("#totals").hidden = !data;
  if (!data) {
    $("#usage-info").textContent = "Connect a virtual key to view its usage.";
    return;
  }
  $("#usage-info").textContent =
    "Totals for this key?s successful requests. Spend includes priced completions only.";
  $("#completed").textContent = count(data.completedRequests);
  $("#sum-tokens").textContent = count(data.tokens.total);
  $("#sum-cost").textContent = money(data.estimatedCostUsd);
  $("#breakdown").replaceChildren(
    ...rows([
      ["Input tokens", count(data.tokens.input)],
      ["Output tokens", count(data.tokens.output)],
      ["Priced completions", count(data.pricedRequests)],
      ["Unpriced completions", count(data.unpricedRequests)],
    ]).children,
  );
}

let usageLoad = 0;
async function loadUsage() {
  if (!virtualKey) return showUsage();
  const sequence = ++usageLoad;
  const key = virtualKey;
  $("#refresh").hidden = false;
  $("#refresh").disabled = true;
  $("#usage-info").textContent = "Checking usage…";
  const response = await call("/v1/usage", key);
  if (sequence !== usageLoad || key !== virtualKey) return;
  $("#refresh").disabled = false;
  if (response.status === 200) {
    summary = response.body;
    renderBudget(summary.requestBudget);
    showUsage();
    return;
  }
  $("#totals").hidden = true;
  if (response.status === 401) renderBudget();
  $("#breakdown").replaceChildren();
  $("#usage-info").textContent =
    response.status === 401
      ? "This key is no longer active. Connect another key."
      : "Usage unavailable. Refresh to try again.";
}

let traceLoad = 0;
async function lookup(id) {
  const sequence = ++traceLoad;
  const key = virtualKey;
  const target = $("#trace");
  $("#request-id").value = id;
  if (!uuid.test(id)) {
    target.textContent = "Enter the full request ID from X-Request-Id.";
    return;
  }
  target.textContent = "Looking up request…";
  const response = await call("/v1/requests/" + id, key);
  if (sequence !== traceLoad || key !== virtualKey) return;
  if (response.status === 200) traceDetail(target, response.body);
  else
    target.textContent =
      {
        401: "This key is no longer active. Connect another key.",
        404: "No request with that ID was found for this key.",
      }[response.status] ?? "Trace unavailable. Try again.";
}
$("#lookup").onsubmit = (event) => {
  event.preventDefault();
  lookup($("#request-id").value.trim());
};
let historyLoad = 0;
async function showTraces() {
  const sequence = ++historyLoad;
  const key = virtualKey;
  const previousTraceLoad = traceLoad;
  $("#lookup").hidden = !virtualKey;
  const list = $("#recent");
  const info = $("#history-info");
  list.replaceChildren();
  if (!key) {
    info.textContent = "Connect a virtual key to look up its request traces.";
    return;
  }
  info.textContent = "Loading recent requests…";
  const response = await call("/v1/requests", key);
  if (sequence !== historyLoad || key !== virtualKey) return;
  if (response.status !== 200) {
    info.textContent =
      response.status === 401
        ? "This key is no longer active. Connect another key."
        : "Recent requests are unavailable. You can still try a request ID.";
    return;
  }
  const requests = response.body.requests;
  info.textContent = requests.length
    ? "Recent requests"
    : "No requests yet for this key.";
  for (const { requestId: id, status } of requests) {
    const button = element(
      "button",
      id.slice(0, 8) + "… · " + status,
      "button outline small",
    );
    button.onclick = () => lookup(id);
    button.title = id;
    list.append(button);
  }
  if (
    requests.length &&
    traceLoad === previousTraceLoad &&
    currentPage === "traces"
  ) {
    lookup(requests[0].requestId);
  }
}

if (virtualKey) $("#connect span").textContent = "Key remembered";
updatePrompt();
renderResponse("text");
route();
if (virtualKey && currentPage !== "usage") loadUsage();
checkHealth();
$(".health").addEventListener("click", checkHealth);
window.addEventListener("focus", checkHealth);
