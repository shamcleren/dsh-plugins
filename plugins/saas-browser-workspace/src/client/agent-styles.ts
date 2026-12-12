export const agentStyles = `
.saas-agent,.saas-browser-dialog,.saas-tool-link {
  --sw-bg:var(--dsw-alias-bg-layer-1,var(--background,#fff));
  --sw-card:var(--dsw-alias-bg-layer-2,var(--background,#fff));
  --sw-ink:var(--dsw-alias-label-primary,var(--foreground,#182239));
  --sw-body:var(--dsw-alias-label-secondary,color-mix(in srgb,var(--sw-ink) 80%,var(--sw-bg)));
  --sw-muted:var(--dsw-alias-label-tertiary,color-mix(in srgb,var(--sw-ink) 67%,var(--sw-bg)));
  --sw-line:var(--dsw-alias-border-l2,color-mix(in srgb,var(--sw-ink) 13%,transparent));
  --sw-soft:color-mix(in srgb,var(--sw-ink) 4.5%,transparent);
  --sw-blue:color-mix(in srgb,var(--dsw-alias-link,#3964fb) 77%,var(--sw-ink));
  --sw-tint:color-mix(in srgb,var(--sw-blue) 8%,var(--sw-card));
  --sw-green:color-mix(in srgb,#049b7c 70%,var(--sw-ink));
  --sw-red:color-mix(in srgb,#e34e42 70%,var(--sw-ink));
  --sw-amber:color-mix(in srgb,#e59619 65%,var(--sw-ink));
  color:var(--sw-ink);font:13px/1.55 system-ui,-apple-system,sans-serif;text-align:start;
  overflow-wrap:anywhere;min-width:0;box-sizing:border-box;
}
.saas-agent *,.saas-browser-dialog * {box-sizing:border-box;min-width:0}
.saas-agent {container:saas / inline-size;background:var(--sw-bg);width:100%}
.saas-workspace {padding:clamp(12px,4%,22px)}
.saas-agent :is(h2,h3,h4,p,blockquote,fieldset,dl,dd,pre),.saas-browser-dialog p {margin:0}
.saas-agent h2 {font-size:17px;line-height:1.36;letter-spacing:-.02em;font-weight:660}
.saas-agent h3 {font-size:15px;font-weight:640;line-height:1.45;letter-spacing:-.012em}
.saas-agent svg,.saas-browser-dialog svg,.saas-tool-link svg {flex:none;vertical-align:middle}
.saas-agent :is(button,select),.saas-browser-dialog button,.saas-tool-link {
  font:inherit;font-size:12.5px;font-weight:520;line-height:1.4;display:inline-flex;justify-content:center;align-items:center;
  gap:5px;max-width:100%;padding:6px 10px;min-height:32px;cursor:pointer;color:var(--sw-body);
  border:1px solid var(--sw-line);border-radius:8px;background:var(--sw-card);overflow-wrap:anywhere;white-space:normal;
}
.saas-agent button:disabled,.saas-browser-dialog button:disabled {opacity:.48;cursor:default}
.saas-agent button:enabled:hover,.saas-browser-dialog button:enabled:hover,.saas-tool-link:hover {background:var(--sw-soft);color:var(--sw-ink)}
.saas-agent :is(button,summary,select,input,textarea):focus-visible,.saas-browser-dialog button:focus-visible,.saas-tool-link:focus-visible {
  outline:2px solid var(--sw-blue);outline-offset:2px;
}
.saas-agent summary {cursor:pointer}
.saas-agent .saas-link,.saas-tool-link {border:0;padding:3px 5px;background:transparent;color:var(--sw-blue);min-height:28px}
.saas-agent .saas-link:enabled:hover {color:var(--sw-blue);background:var(--sw-tint)}
.saas-agent .saas-approve,.saas-agent .saas-approve:enabled:hover {background:var(--sw-ink);border-color:var(--sw-ink);color:var(--sw-bg)}
.saas-agent .saas-approve:enabled:hover {background:var(--sw-body)}
.saas-agent button[aria-expanded=true] svg:last-child {transform:rotate(180deg)}
.saas-agent small,.saas-agent-caption,.saas-caption,.saas-agent-eyebrow {color:var(--sw-muted);font-size:12px;line-height:1.55}
.saas-agent .saas-agent-error,.saas-agent .saas-agent-notice,.saas-agent .saas-truncated {
  padding:10px 12px;margin:10px 0;border-radius:9px;background:color-mix(in srgb,var(--sw-amber) 10%,transparent);color:var(--sw-body)
}
.saas-agent .saas-agent-error {color:var(--sw-red);background:color-mix(in srgb,var(--sw-red) 8%,transparent)}
.saas-agent-notice button {margin-top:8px}
.saas-agent .saas-truncated {font-size:12px}
.saas-agent-tools,.saas-agent-actions,.saas-site-header,.saas-browser-tools,.saas-selection,.saas-meta,.saas-log header {
  display:flex;align-items:center;flex-wrap:wrap;gap:6px
}
.saas-masthead {display:flex;gap:11px;align-items:center;padding:2px 0 15px}
.saas-masthead>div {flex:1}
.saas-agent .saas-brand {
  display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:12px;color:white;
  background:linear-gradient(145deg,#6389ff,#2b50de);box-shadow:inset 0 1px 1px #fff4,0 2px 4px #1735ad20;
}
.saas-meta {margin-top:3px;gap:3px 12px;color:var(--sw-muted);font-size:11.5px}
.saas-meta>span {display:inline-flex;align-items:center;gap:4px}
.saas-agent-status i {width:6px;height:6px;border-radius:50%;background:#13ac86;margin:0 3px;box-shadow:0 0 0 3px #13ac8617}
.saas-agent-status:is(.working,.queued,.thinking) i {background:var(--sw-blue);box-shadow:0 0 0 3px var(--sw-tint)}
.saas-agent-status:is(.awaiting_input,.awaiting_approval,.human) i {background:#ed9a26;box-shadow:0 0 0 3px #ed9a261c}
.saas-agent-status:is(.offline,.failed) i {background:var(--sw-red);box-shadow:none}
.saas-settings[aria-pressed=true] {background:var(--sw-tint);color:var(--sw-blue)}
.saas-browser-tools {padding:6px 0;gap:2px;border-block:1px solid var(--sw-line)}
.saas-browser-tools>div {display:flex;gap:2px;flex-wrap:wrap;margin-inline-start:auto}
.saas-browser-tools button {border:0;background:transparent;padding:5px 7px;min-height:30px}
.saas-browser-tools button[aria-expanded=true] {background:var(--sw-tint);color:var(--sw-blue);opacity:1}
.saas-browser-tools>div button:last-child {width:30px}
.saas-selection {padding:10px 12px;background:var(--sw-tint);border-radius:10px;margin:10px 0}
.saas-selection>div {flex:1 1 130px}
.saas-selection strong,.saas-log small {display:block}
.saas-selection small {font-size:11px;color:var(--sw-blue)}
.saas-agent-empty {text-align:center;padding:36px 12px;color:var(--sw-muted);max-width:400px;margin:auto}
.saas-agent-empty>svg {color:var(--sw-blue)}
.saas-agent-empty h3 {font-size:17px;margin:14px 0 5px;color:var(--sw-ink)}
.saas-agent-empty p {margin:4px 0 16px}
.saas-agent-empty blockquote {text-align:start;border:0;border-radius:12px;background:var(--sw-soft);padding:13px;color:var(--sw-body)}
.saas-agent-empty .saas-approve {padding:9px 16px}
.saas-chat {border:1px solid var(--sw-line);border-radius:16px;padding:16px;box-shadow:0 3px 9px #17285406}
.saas-chat .saas-masthead {padding-bottom:0}
.saas-chat .saas-brand {width:34px;height:34px;border-radius:10px}
.saas-chat .saas-masthead h2 {font-size:15px}
.saas-tool-link {font-size:12px;color:var(--sw-muted);gap:7px}
.saas-tool-link svg:last-child {opacity:.7}

/* One result set in both the conversation and the dock. */
.saas-query-title,.saas-compare header,.saas-search,.saas-source summary,.saas-record-head {
  display:flex;align-items:center;gap:8px
}
.saas-query-title {margin:15px 0 10px;justify-content:space-between;min-height:28px}
.saas-query-title h3 {font-size:15px;display:flex;align-items:center;gap:9px}
.saas-query-title h3 span {font-size:12px;font-weight:550;letter-spacing:0;color:var(--sw-muted);font-variant-numeric:tabular-nums}
.saas-filter {display:grid;gap:11px;margin-bottom:12px}
.saas-search {padding:0 10px 0 12px;min-height:40px;border:1px solid var(--sw-line);border-radius:10px;background:var(--sw-soft);color:var(--sw-muted)}
.saas-search:focus-within {background:var(--sw-card);color:var(--sw-blue);border-color:var(--sw-blue);box-shadow:0 0 0 3px var(--sw-tint)}
.saas-search input[type=search] {
  min-width:0;width:100%;flex:1;font:inherit;line-height:1.5;color:var(--sw-ink);
  appearance:none;outline:none;border:0;background:transparent;padding:8px 0;box-shadow:none;
}
.saas-search input::-webkit-search-cancel-button {display:none}
.saas-search input::placeholder,.saas-site-form input::placeholder {color:var(--sw-muted);opacity:1}
.saas-search button,.saas-compare .saas-remove {border:0;background:transparent;padding:3px;min-height:26px;width:26px}
.saas-facets,.saas-tags,.saas-active-tags {display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.saas-facets button {border:0;padding:5px 11px;min-height:30px;border-radius:20px;background:var(--sw-soft);gap:7px}
.saas-facets button span {font-size:11px;opacity:.8;font-variant-numeric:tabular-nums}
.saas-facets button[aria-pressed=true],.saas-facets button[aria-pressed=true]:enabled:hover {color:var(--sw-bg);background:var(--sw-ink)}
.saas-tags button:not(.saas-link),.saas-active-tags button {
  border:0;padding:3px 8px;min-height:24px;border-radius:6px;font-size:11.5px;font-weight:480;color:var(--sw-muted);background:var(--sw-soft);
}
.saas-tags button[aria-pressed=true],.saas-tags button[aria-pressed]:enabled:hover,.saas-active-tags button {color:var(--sw-blue);background:var(--sw-tint)}
.saas-tags .saas-link {font-size:12px;min-height:24px;margin-inline-start:auto}
.saas-records article {
  display:grid;grid-template-columns:minmax(0,1fr) max-content;align-items:center;gap:6px 9px;
  padding:16px 3px;border-top:1px solid var(--sw-line);
}
.saas-records article:last-child {border-bottom:1px solid var(--sw-line)}
.saas-records article:is([data-selected=true],[data-compared=true]) {
  background:var(--sw-tint);border-color:transparent;border-radius:11px;padding-inline:11px;
}
.saas-records article:is([data-selected=true],[data-compared=true])+article {border-color:transparent}
.saas-records article[data-compared=true]+article[data-compared=true] {margin-top:5px}
.saas-records article[data-selected=true] {box-shadow:inset 3px 0 var(--sw-blue)}
.saas-records mark {background:color-mix(in srgb,#ffce56 36%,transparent);color:inherit;border-radius:3px}
.saas-record-head {grid-row:1;grid-column:1;gap:11px}
.saas-symbol {
  width:35px;height:35px;flex:none;display:grid;place-items:center;border-radius:10px;color:var(--symbol,var(--sw-blue));
  background:color-mix(in srgb,currentColor 10%,var(--sw-card));
}
.saas-symbol.nodes {--symbol:var(--sw-green)}
.saas-symbol.file {--symbol:color-mix(in srgb,#9955ec 75%,var(--sw-ink))}
.saas-symbol.box {--symbol:var(--sw-amber)}
.saas-record-head h3 {font-size:14.5px}
.saas-record-head .saas-caption {font-size:11.5px;line-height:1.5;margin-top:2px}
.saas-description {grid-column:1/-1;font-size:13px;color:var(--sw-body);line-height:1.65;white-space:pre-wrap}
.saas-tags {grid-column:1}
.saas-records .saas-compare-toggle {grid-area:1/2;justify-self:end;color:var(--sw-muted);white-space:nowrap;font-size:12px}
.saas-records .saas-compare-toggle[aria-pressed=true] {color:var(--sw-blue)}
.saas-records :is(.saas-inspect,.saas-chosen) {grid-column:2;justify-self:end;margin-inline-end:0}
.saas-records .saas-inspect {font-size:12px;white-space:nowrap;max-width:none}
.saas-agent .saas-inspect {font-weight:590}
.saas-chosen,.saas-compare header strong {display:inline-flex;align-items:center;gap:5px;min-height:28px;font-weight:570;color:var(--sw-blue);font-size:12px}
.saas-chosen {color:var(--sw-green);padding:0 5px}
.saas-agent .saas-load-more {width:100%;margin-top:10px}
.saas-no-matches {padding:30px 12px;text-align:center;color:var(--sw-muted);background:var(--sw-soft);border-radius:12px}
.saas-no-matches p {margin:8px auto 12px}
.saas-compare {border:1px solid color-mix(in srgb,var(--sw-blue) 25%,transparent);padding:10px 13px;margin-bottom:14px;border-radius:13px;background:var(--sw-tint)}
.saas-compare header {justify-content:space-between}
.saas-compare:focus-visible {outline:2px solid var(--sw-blue);outline-offset:2px}
.saas-outside {display:block;color:var(--sw-blue);font-size:11px}
.saas-compare+.saas-caption {margin-bottom:8px}
.saas-compare>div {display:grid;grid-auto-columns:1fr;grid-auto-flow:column;row-gap:5px;margin-top:8px}
.saas-compare>div>div {display:grid;grid-template-rows:subgrid;grid-row:span 4;position:relative;align-items:start}
.saas-compare>div>div:only-child {grid-row:span 1}
.saas-compare>div>div+div {border-left:1px solid var(--sw-line);padding-left:11px;margin-left:11px}
.saas-compare .saas-remove {position:absolute;right:-5px;top:-3px}
.saas-compare>div strong {padding-inline-end:20px;font-size:14px}
.saas-compare p {color:var(--sw-body);font-size:13px;max-height:12em;overflow:auto;white-space:pre-wrap}
.saas-compare .saas-inspect {justify-self:start;padding:4px 0;font-size:12px}
.saas-source {font-size:11.5px;color:var(--sw-muted);margin-top:12px}
.saas-source summary {min-height:28px;gap:6px;list-style:none}
.saas-source summary::-webkit-details-marker {display:none}
.saas-source[open] summary svg:last-child {transform:rotate(180deg)}
.saas-source div {margin-top:4px}

/* Human decisions and execution receipts. */
.saas-agent-prompt,.saas-log article,.saas-site-manager {
  padding:15px;margin:12px 0;border:1px solid var(--sw-line);background:var(--sw-card);border-radius:14px;
}
.saas-agent-prompt>p,.saas-log p {margin:6px 0}
.saas-agent-prompt fieldset {border:0;padding:0;margin-top:10px}
.saas-agent-prompt input,.saas-agent-prompt textarea {width:100%;max-width:100%}
.saas-agent-actions {margin-top:12px}
.saas-approval {border-color:color-mix(in srgb,#e6a135 55%,var(--sw-card));box-shadow:0 3px 12px #77400906}
.saas-approval>header {display:flex;align-items:center;gap:6px;color:var(--sw-amber);font-size:12px;font-weight:620;margin-bottom:8px}
.saas-approval figure {position:relative;margin:12px 0 5px;border:1px solid var(--sw-line);border-radius:9px;overflow:hidden}
.saas-approval img {display:block;width:100%}
.saas-approval figure span {position:absolute;outline:2px solid #ec950a;min-width:2px;min-height:2px;pointer-events:none}
.saas-approval dl {margin:12px 0}
.saas-approval dt,.saas-log h4 {font-size:12px;color:var(--sw-muted);font-weight:490}
.saas-approval dd {white-space:pre-wrap;margin:3px 0 10px}
.saas-diff {display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center}
.saas-diff>div {padding:10px 12px;border-radius:8px;background:var(--sw-soft);align-self:stretch}
.saas-diff>div:last-child {background:var(--sw-tint);color:var(--sw-blue)}
.saas-diff dd {font-size:14px;font-weight:600;margin-bottom:0}
.saas-approval details {margin-block:10px}
.saas-approval .saas-agent-actions {justify-content:flex-end;gap:8px}
.saas-approval .saas-agent-actions button {min-height:36px}
.saas-log {margin:12px 0;max-height:55vh;overflow:auto}
.saas-log header {justify-content:space-between;margin-bottom:12px}
.saas-log pre {font:inherit;white-space:pre-wrap;padding:10px 12px;border-radius:8px;background:var(--sw-soft);margin-top:4px}
.saas-log h4 {margin-top:10px}
.saas-log footer {font-size:11px;color:var(--sw-muted);margin-top:12px}
.saas-run-status {font-size:12px;color:var(--sw-blue)}
.saas-run-status.completed {color:var(--sw-green)}
.saas-run-status.failed,.saas-log [role=alert] {color:var(--sw-red)}
.saas-run-status.uncertain {color:var(--sw-amber)}

/* Live page and the login / screenshot dialogs. */
.saas-browser-dialog {
  width:min(1280px,94vw);max-width:94vw;max-height:95vh;padding:0;border:1px solid var(--sw-line);
  border-radius:15px;background:var(--sw-bg);box-shadow:0 24px 100px #0004;
}
.saas-browser-dialog::backdrop {background:#15243a66;backdrop-filter:blur(3px)}
.saas-browser-dialog header {position:sticky;top:0;z-index:2;background:var(--sw-bg);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:14px 18px;gap:10px}
.saas-browser-dialog header p {font-size:12px;color:var(--sw-muted);margin-top:4px}
.saas-browser-dialog header>div:last-child {display:flex;gap:8px;flex-wrap:wrap}
.saas-browser-dialog footer {font-size:12px;color:var(--sw-muted);padding:10px 18px}
.saas-browser-dialog>p {padding:0 18px;color:var(--sw-red)}
.saas-stream {position:relative;min-height:0;background:var(--sw-soft);border:1px solid var(--sw-line);border-radius:10px;overflow:hidden;margin:10px 0}
.saas-stream canvas {display:block;width:100%;height:auto}
.saas-stream canvas[data-interactive=true] {cursor:pointer}
.saas-stream[data-stale=true] canvas {opacity:.5;filter:grayscale(.6)}
.saas-stream .saas-frame-notice,.saas-stream .saas-stream-error {
  position:absolute;inset:0 0 auto;margin:0;padding:8px 12px;background:#fff3dd;color:#71551b;pointer-events:none;z-index:1
}
.saas-stream-input {position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;resize:none;padding:0;border:0}
.saas-browser-dialog .saas-stream,.saas-approval .saas-browser-dialog figure {border:0;border-radius:0;margin:0}

/* Site setup */
.saas-agent .saas-site-select,.saas-agent .saas-filter select,.saas-site-form input:not([type=checkbox]),.saas-site-form textarea {
  display:block;width:100%;max-width:100%;padding:8px 10px;border:1px solid var(--sw-line);
  border-radius:8px;background:var(--sw-card);font:inherit;color:var(--sw-ink);text-overflow:ellipsis;
}
.saas-agent .saas-site-select {margin-bottom:12px}
.saas-site-header {justify-content:space-between;gap:10px}
.saas-site-header>div:first-child {flex:1 1 190px}
.saas-site-header p {margin-top:4px}
.saas-agent-list article {border-top:1px solid var(--sw-line);margin-top:14px;padding-top:14px}
.saas-agent-list p {margin-top:4px;color:var(--sw-muted);font-size:12px}
.saas-agent-list .saas-agent-tools {margin-top:8px}
.saas-agent-list [data-selected=true] .saas-agent-eyebrow {color:var(--sw-blue)}
.saas-site-form {display:grid;gap:12px;margin-top:16px;padding-top:14px;border-top:1px solid var(--sw-line)}
.saas-site-form h4 {font-size:14px}
.saas-site-form label {display:grid;gap:5px;font-size:12px;color:var(--sw-body)}
.saas-site-form :is(input,textarea) {font-size:13px;resize:vertical}
.saas-site-form details {border-top:1px solid var(--sw-line);padding-top:10px}
.saas-site-form details label {margin-top:8px}
.saas-site-form summary {font-weight:570}
.saas-site-form details p {margin-top:5px}
.saas-site-form .saas-site-checkbox {display:flex;align-items:center;gap:8px}
.saas-site-form .saas-agent-actions {margin-top:2px}
.saas-selector-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,175px),1fr));gap:4px 10px}
@container saas (min-width:440px) {
  .saas-records :is(.saas-description,.saas-tags) {padding-inline-start:46px}
  .saas-record-head h3 {font-size:15px}
  .saas-records article {padding-block:17px;row-gap:7px}
  .saas-filter {display:flex;flex-wrap:wrap;align-items:center}
  .saas-search {flex:1 1 205px}
  .saas-agent .saas-filter select {width:auto;max-width:45%}
  .saas-active-tags {flex-basis:100%}
}
@container saas (max-width:330px) {
  .saas-masthead {gap:8px;align-items:flex-start}
  .saas-masthead .saas-brand {width:32px;height:32px;border-radius:9px}
  .saas-masthead button {padding:5px 7px;font-size:12px}
  .saas-masthead h2 {font-size:15px}
  .saas-browser-tools button,.saas-facets button {font-size:12px;padding:5px 7px}
  .saas-agent-prompt,.saas-site-manager {padding:11px}
  .saas-records article {column-gap:5px;padding:13px 0}
  .saas-records .saas-inspect {max-width:125px;white-space:normal}
  .saas-record-head {align-items:flex-start}
}
@media (prefers-reduced-motion:no-preference) {
  .saas-agent button,.saas-records article {transition:background-color .15s,border-color .15s,color .15s}
  .saas-agent-status:is(.working,.thinking) i {animation:saas-pulse 1.2s infinite}
}
@keyframes saas-pulse {50%{opacity:.35}}
`
