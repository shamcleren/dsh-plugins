export const agentStyles = `
.lw-agent,.lw-browser-dialog,.lw-tool-link,.lw-composer-wrap {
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
.lw-agent *,.lw-browser-dialog * {box-sizing:border-box;min-width:0}
.lw-agent {container:lw / inline-size;background:var(--sw-bg);width:100%}
.lw-workspace {padding:clamp(12px,4%,22px)}
.lw-agent :is(h2,h3,h4,p,blockquote,fieldset,dl,dd,pre),.lw-browser-dialog p {margin:0}
.lw-agent h2 {font-size:17px;line-height:1.36;letter-spacing:-.02em;font-weight:660}
.lw-agent h3 {font-size:15px;font-weight:640;line-height:1.45;letter-spacing:-.012em}
.lw-agent svg,.lw-browser-dialog svg,.lw-tool-link svg,.lw-composer-trigger svg {flex:none;vertical-align:middle}
.lw-agent :where(button,select):not(.lw-genui-wrap *),.lw-browser-dialog button,.lw-tool-link {
  font:inherit;font-size:12.5px;font-weight:520;line-height:1.4;display:inline-flex;justify-content:center;align-items:center;
  gap:5px;max-width:100%;padding:6px 10px;min-height:32px;cursor:pointer;color:var(--sw-body);
  border:1px solid var(--sw-line);border-radius:8px;background:var(--sw-card);overflow-wrap:anywhere;white-space:normal;
}
.lw-agent :where(button):not(.lw-genui-wrap *):disabled,.lw-browser-dialog button:disabled {opacity:.48;cursor:default}
.lw-agent :where(button):not(.lw-genui-wrap *):enabled:hover,.lw-browser-dialog button:enabled:hover,.lw-tool-link:hover {background:var(--sw-soft);color:var(--sw-ink)}
.lw-agent :is(button,summary,select,input,textarea):focus-visible,.lw-browser-dialog button:focus-visible,.lw-tool-link:focus-visible,.lw-composer-trigger:focus-visible {
  outline:2px solid var(--sw-blue);outline-offset:2px;
}
.lw-agent summary {cursor:pointer}
.lw-agent .lw-link,.lw-tool-link {border:0;padding:3px 5px;background:transparent;color:var(--sw-blue);min-height:28px}
.lw-agent .lw-link:enabled:hover {color:var(--sw-blue);background:var(--sw-tint)}
.lw-agent .lw-approve,.lw-agent .lw-approve:enabled:hover {background:var(--sw-ink);border-color:var(--sw-ink);color:var(--sw-bg)}
.lw-agent .lw-approve:enabled:hover {background:var(--sw-body)}
.lw-agent button:not(.lw-genui-wrap *)[aria-expanded=true] svg:last-child {transform:rotate(180deg)}
.lw-agent small,.lw-agent-caption,.lw-caption,.lw-agent-eyebrow {color:var(--sw-muted);font-size:12px;line-height:1.55}
.lw-agent .lw-agent-error,.lw-agent .lw-agent-notice,.lw-agent .lw-truncated {
  padding:10px 12px;margin:10px 0;border-radius:9px;background:color-mix(in srgb,var(--sw-amber) 10%,transparent);color:var(--sw-body)
}
.lw-agent .lw-agent-error {color:var(--sw-red);background:color-mix(in srgb,var(--sw-red) 8%,transparent)}
.lw-agent-notice button {margin-top:8px}
.lw-agent .lw-truncated {font-size:12px}
.lw-agent-tools,.lw-agent-actions,.lw-site-header,.lw-browser-tools,.lw-selection,.lw-meta,.lw-log header {
  display:flex;align-items:center;flex-wrap:wrap;gap:6px
}
.lw-masthead {display:flex;gap:11px;align-items:center;padding:2px 0 15px}
.lw-masthead>div {flex:1}
.lw-agent .lw-brand {
  display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:12px;color:white;
  background:linear-gradient(145deg,#6389ff,#2b50de);box-shadow:inset 0 1px 1px #fff4,0 2px 4px #1735ad20;
}
.lw-meta {margin-top:3px;gap:3px 12px;color:var(--sw-muted);font-size:11.5px}
.lw-meta>span {display:inline-flex;align-items:center;gap:4px}
.lw-agent-status {display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:var(--sw-muted)}
.lw-agent-status i {width:6px;height:6px;border-radius:50%;background:#13ac86;margin:0 3px;box-shadow:0 0 0 3px #13ac8617}
.lw-agent-status:is(.working,.queued,.thinking) i {background:var(--sw-blue);box-shadow:0 0 0 3px var(--sw-tint)}
.lw-agent-status:is(.awaiting_input,.awaiting_approval,.human) i {background:#ed9a26;box-shadow:0 0 0 3px #ed9a261c}
.lw-agent-status:is(.offline,.failed) i {background:var(--sw-red);box-shadow:none}
.lw-settings[aria-pressed=true] {background:var(--sw-tint);color:var(--sw-blue)}
.lw-browser-tools {padding:6px 0;gap:2px;border-block:1px solid var(--sw-line)}
.lw-browser-tools>div {display:flex;gap:2px;flex-wrap:wrap;margin-inline-start:auto}
.lw-browser-tools button {border:0;background:transparent;padding:5px 7px;min-height:30px}
.lw-browser-tools button[aria-expanded=true] {background:var(--sw-tint);color:var(--sw-blue);opacity:1}
.lw-browser-tools>div button:last-child {width:30px}
.lw-selection {padding:10px 12px;background:var(--sw-tint);border-radius:10px;margin:10px 0}
.lw-selection>div {flex:1 1 130px}
.lw-selection strong,.lw-log small {display:block}
.lw-selection small {font-size:11px;color:var(--sw-blue)}
.lw-agent-empty {text-align:center;padding:30px 12px;color:var(--sw-muted);max-width:400px;margin:auto}
.lw-agent-empty>svg {color:var(--sw-blue)}
.lw-agent-empty h3 {font-size:16px;margin:12px 0 5px;color:var(--sw-ink)}
.lw-agent-empty p {margin:4px 0 14px}
.lw-agent-empty blockquote {text-align:start;border:0;border-radius:12px;background:var(--sw-soft);padding:13px;color:var(--sw-body)}
.lw-agent-empty .lw-approve {padding:9px 16px}

/* Chat presentation card: airy, minimal topbar that blends into conversation. */
.lw-chat {border:1px solid color-mix(in srgb,var(--sw-line) 85%,transparent);border-radius:18px;padding:18px 20px;box-shadow:0 4px 18px #17285408,0 1px 3px #17285405}
.lw-chat[data-snapshot=historical] {border-style:dashed;box-shadow:none}
.lw-chat .lw-masthead {padding-bottom:10px;flex-wrap:wrap}
.lw-chat .lw-brand {width:34px;height:34px;border-radius:10px}
.lw-chat .lw-masthead h2 {font-size:15px}
.lw-topbar {display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-bottom:12px;margin-bottom:4px;border-bottom:1px solid color-mix(in srgb,var(--sw-line) 65%,transparent)}
.lw-topbar-title {flex:1 1 180px;min-width:0}
.lw-topbar-title h2 {font-size:16px;font-weight:650;letter-spacing:-.02em;line-height:1.35}
.lw-host-pill {display:inline-flex;align-items:center;gap:4px;color:var(--sw-muted);font-size:11.5px}
.lw-chat-actions {display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-inline-start:auto}
.lw-agent .lw-ghost-btn {border:0;background:transparent;padding:4px 8px;min-height:28px;border-radius:8px;font-size:12px;color:var(--sw-muted)}
.lw-agent .lw-ghost-btn:enabled:hover {background:var(--sw-soft);color:var(--sw-ink)}
.lw-view-switch {display:inline-flex;padding:2px;border-radius:9px;background:var(--sw-soft);border:1px solid color-mix(in srgb,var(--sw-line) 70%,transparent);gap:2px}
.lw-agent .lw-view-switch button {border:0;background:transparent;padding:3px 9px;min-height:24px;border-radius:7px;font-size:11.5px;color:var(--sw-muted)}
.lw-agent .lw-view-switch button[aria-pressed=true] {background:var(--sw-card);color:var(--sw-ink);box-shadow:0 1px 2px #0f172a14}
.lw-snapshot-badge,.lw-session-chip {display:inline-flex;align-items:center;padding:1px 7px;border-radius:99px;font-size:11px;font-weight:540}
.lw-snapshot-badge {background:var(--sw-soft);color:var(--sw-muted)}
.lw-session-chip {background:var(--sw-tint);color:var(--sw-blue)}

/* Session composer dock and quick-open trigger. */
.lw-session-dock {
  border:1px solid color-mix(in srgb,var(--sw-line) 85%,transparent);border-radius:14px;
  padding:8px 12px;margin-bottom:8px;background:var(--sw-card);
  box-shadow:0 2px 10px #17285408;
}
.lw-dock-strip {display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;min-height:28px}
.lw-dock-info {display:flex;align-items:center;gap:8px;flex:1 1 160px;min-width:0}
.lw-dock-host {font-size:12.5px;font-weight:600;color:var(--sw-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:280px}
.lw-dock-actions {display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-inline-start:auto}
.lw-dock-note {margin-top:6px}
.lw-session-dock .lw-agent-prompt {margin:10px 0 2px}
.lw-composer-wrap {position:relative;display:inline-flex;align-items:center}
.lw-composer-trigger {
  width:28px;height:28px;padding:0;border:0;border-radius:7px;background:transparent;
  color:var(--sw-muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;
}
.lw-composer-trigger:hover,.lw-composer-trigger[aria-expanded=true] {background:var(--sw-soft);color:var(--sw-ink)}
.lw-composer-trigger[data-active=true] {color:var(--sw-blue);background:var(--sw-tint)}
.lw-composer-popover {
  position:absolute;left:0;bottom:calc(100% + 8px);z-index:40;width:min(360px,86vw);
  padding:12px;border:1px solid var(--sw-line);border-radius:14px;background:var(--sw-bg);
  box-shadow:0 12px 32px #0f172a24;
}
.lw-composer-popover[data-placement=bottom] {bottom:auto;top:calc(100% + 8px)}
.lw-composer-popover .lw-quick-url {margin-bottom:8px}
.lw-popover-sites {margin:8px 0;display:grid;gap:6px}
.lw-popover-chips {display:flex;flex-wrap:wrap;gap:6px}
.lw-popover-chips button {min-height:26px;padding:3px 9px;font-size:12px;border-radius:99px}
.lw-popover-chips button[aria-pressed=true] {background:var(--sw-tint);color:var(--sw-blue);border-color:color-mix(in srgb,var(--sw-blue) 35%,transparent)}
.lw-popover-foot {display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:6px;padding-top:8px;border-top:1px solid var(--sw-line)}

.lw-quick-url {display:flex;align-items:center;gap:6px;padding:3px 4px 3px 10px;margin:0 0 12px;border:1px solid var(--sw-line);border-radius:10px;background:var(--sw-soft);color:var(--sw-muted)}
.lw-quick-url:focus-within {background:var(--sw-card);border-color:var(--sw-blue);box-shadow:0 0 0 3px var(--sw-tint);color:var(--sw-blue)}
.lw-quick-url input {flex:1;min-width:0;border:0;outline:none;background:transparent;font:inherit;font-size:12.5px;color:var(--sw-ink);padding:5px 0}
.lw-quick-url input::placeholder {color:var(--sw-muted);opacity:1}
.lw-quick-url button {flex:none;padding:4px 10px;min-height:28px;font-size:12px;border-radius:7px}
.lw-genui-wrap {margin-top:8px;min-width:0;overflow-x:auto}
.lw-genui-subtitle {margin:0 0 10px}
.lw-tool-link {font-size:12px;color:var(--sw-muted);gap:7px}
.lw-tool-link svg:last-child {opacity:.7}

/* One result set in both the conversation and the dock. */
.lw-query-title,.lw-compare header,.lw-search,.lw-source summary,.lw-record-head {
  display:flex;align-items:center;gap:8px
}
.lw-query-title {margin:15px 0 10px;justify-content:space-between;min-height:28px}
.lw-query-title h3 {font-size:15px;display:flex;align-items:center;gap:9px}
.lw-query-title h3 span {font-size:12px;font-weight:550;letter-spacing:0;color:var(--sw-muted);font-variant-numeric:tabular-nums}
.lw-filter {display:grid;gap:11px;margin-bottom:12px}
.lw-search {padding:0 10px 0 12px;min-height:40px;border:1px solid var(--sw-line);border-radius:10px;background:var(--sw-soft);color:var(--sw-muted)}
.lw-search:focus-within {background:var(--sw-card);color:var(--sw-blue);border-color:var(--sw-blue);box-shadow:0 0 0 3px var(--sw-tint)}
.lw-search input[type=search] {
  min-width:0;width:100%;flex:1;font:inherit;line-height:1.5;color:var(--sw-ink);
  appearance:none;outline:none;border:0;background:transparent;padding:8px 0;box-shadow:none;
}
.lw-search input::-webkit-search-cancel-button {display:none}
.lw-search input::placeholder,.lw-site-form input::placeholder {color:var(--sw-muted);opacity:1}
.lw-search button,.lw-compare .lw-remove {border:0;background:transparent;padding:3px;min-height:26px;width:26px}
.lw-facets,.lw-tags,.lw-active-tags {display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.lw-facets button {border:0;padding:5px 11px;min-height:30px;border-radius:20px;background:var(--sw-soft);gap:7px}
.lw-facets button span {font-size:11px;opacity:.8;font-variant-numeric:tabular-nums}
.lw-facets button[aria-pressed=true],.lw-facets button[aria-pressed=true]:enabled:hover {color:var(--sw-bg);background:var(--sw-ink)}
.lw-tags button:not(.lw-link),.lw-active-tags button {
  border:0;padding:3px 8px;min-height:24px;border-radius:6px;font-size:11.5px;font-weight:480;color:var(--sw-muted);background:var(--sw-soft);
}
.lw-tags button[aria-pressed=true],.lw-tags button[aria-pressed]:enabled:hover,.lw-active-tags button {color:var(--sw-blue);background:var(--sw-tint)}
.lw-tags .lw-link {font-size:12px;min-height:24px;margin-inline-start:auto}
.lw-records article {
  display:grid;grid-template-columns:minmax(0,1fr) max-content;align-items:center;gap:6px 9px;
  padding:16px 3px;border-top:1px solid var(--sw-line);
}
.lw-records article:last-child {border-bottom:1px solid var(--sw-line)}
.lw-records article:is([data-selected=true],[data-compared=true]) {
  background:var(--sw-tint);border-color:transparent;border-radius:11px;padding-inline:11px;
}
.lw-records article:is([data-selected=true],[data-compared=true])+article {border-color:transparent}
.lw-records article[data-compared=true]+article[data-compared=true] {margin-top:5px}
.lw-records article[data-selected=true] {box-shadow:inset 3px 0 var(--sw-blue)}
.lw-records mark {background:color-mix(in srgb,#ffce56 36%,transparent);color:inherit;border-radius:3px}
.lw-record-head {grid-row:1;grid-column:1;gap:11px}
.lw-symbol {
  width:35px;height:35px;flex:none;display:grid;place-items:center;border-radius:10px;color:var(--symbol,var(--sw-blue));
  background:color-mix(in srgb,currentColor 10%,var(--sw-card));
}
.lw-symbol.nodes {--symbol:var(--sw-green)}
.lw-symbol.file {--symbol:color-mix(in srgb,#9955ec 75%,var(--sw-ink))}
.lw-symbol.box {--symbol:var(--sw-amber)}
.lw-record-head h3 {font-size:14.5px}
.lw-record-head .lw-caption {font-size:11.5px;line-height:1.5;margin-top:2px}
.lw-description {grid-column:1/-1;font-size:13px;color:var(--sw-body);line-height:1.65;white-space:pre-wrap}
.lw-tags {grid-column:1}
.lw-records .lw-compare-toggle {grid-area:1/2;justify-self:end;color:var(--sw-muted);white-space:nowrap;font-size:12px}
.lw-records .lw-compare-toggle[aria-pressed=true] {color:var(--sw-blue)}
.lw-records :is(.lw-inspect,.lw-chosen) {grid-column:2;justify-self:end;margin-inline-end:0}
.lw-records .lw-inspect {font-size:12px;white-space:nowrap;max-width:none}
.lw-agent .lw-inspect {font-weight:590}
.lw-chosen,.lw-compare header strong {display:inline-flex;align-items:center;gap:5px;min-height:28px;font-weight:570;color:var(--sw-blue);font-size:12px}
.lw-chosen {color:var(--sw-green);padding:0 5px}
.lw-agent .lw-load-more {width:100%;margin-top:10px}
.lw-no-matches {padding:30px 12px;text-align:center;color:var(--sw-muted);background:var(--sw-soft);border-radius:12px}
.lw-no-matches p {margin:8px auto 12px}
.lw-compare {border:1px solid color-mix(in srgb,var(--sw-blue) 25%,transparent);padding:10px 13px;margin-bottom:14px;border-radius:13px;background:var(--sw-tint)}
.lw-compare header {justify-content:space-between}
.lw-compare:focus-visible {outline:2px solid var(--sw-blue);outline-offset:2px}
.lw-outside {display:block;color:var(--sw-blue);font-size:11px}
.lw-compare+.lw-caption {margin-bottom:8px}
.lw-compare>div {display:grid;grid-auto-columns:1fr;grid-auto-flow:column;row-gap:5px;margin-top:8px}
.lw-compare>div>div {display:grid;grid-template-rows:subgrid;grid-row:span 4;position:relative;align-items:start}
.lw-compare>div>div:only-child {grid-row:span 1}
.lw-compare>div>div+div {border-left:1px solid var(--sw-line);padding-left:11px;margin-left:11px}
.lw-compare .lw-remove {position:absolute;right:-5px;top:-3px}
.lw-compare>div strong {padding-inline-end:20px;font-size:14px}
.lw-compare p {color:var(--sw-body);font-size:13px;max-height:12em;overflow:auto;white-space:pre-wrap}
.lw-compare .lw-inspect {justify-self:start;padding:4px 0;font-size:12px}
.lw-source {font-size:11.5px;color:var(--sw-muted);margin-top:12px}
.lw-source summary {min-height:28px;gap:6px;list-style:none}
.lw-source summary::-webkit-details-marker {display:none}
.lw-source[open] summary svg:last-child {transform:rotate(180deg)}
.lw-source div {margin-top:4px}

/* Human decisions and execution receipts. */
.lw-agent-prompt,.lw-log article,.lw-site-manager {
  padding:15px;margin:12px 0;border:1px solid var(--sw-line);background:var(--sw-card);border-radius:14px;
}
.lw-agent-prompt>p,.lw-log p {margin:6px 0}
.lw-agent-prompt fieldset {border:0;padding:0;margin-top:10px}
.lw-agent-prompt input,.lw-agent-prompt textarea {width:100%;max-width:100%}
.lw-agent-actions {margin-top:12px}
.lw-approval {border-color:color-mix(in srgb,#e6a135 55%,var(--sw-card));box-shadow:0 3px 12px #77400906}
.lw-approval>header {display:flex;align-items:center;gap:6px;color:var(--sw-amber);font-size:12px;font-weight:620;margin-bottom:8px}
.lw-approval figure {position:relative;margin:12px 0 5px;border:1px solid var(--sw-line);border-radius:9px;overflow:hidden}
.lw-approval img {display:block;width:100%}
.lw-approval figure span {position:absolute;outline:2px solid #ec950a;min-width:2px;min-height:2px;pointer-events:none}
.lw-approval dl {margin:12px 0}
.lw-approval dt,.lw-log h4 {font-size:12px;color:var(--sw-muted);font-weight:490}
.lw-approval dd {white-space:pre-wrap;margin:3px 0 10px}
.lw-diff {display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center}
.lw-diff>div {padding:10px 12px;border-radius:8px;background:var(--sw-soft);align-self:stretch}
.lw-diff>div:last-child {background:var(--sw-tint);color:var(--sw-blue)}
.lw-diff dd {font-size:14px;font-weight:600;margin-bottom:0}
.lw-approval details {margin-block:10px}
.lw-approval .lw-agent-actions {justify-content:flex-end;gap:8px}
.lw-approval .lw-agent-actions button {min-height:36px}
.lw-log {margin:12px 0;max-height:55vh;overflow:auto}
.lw-log header {justify-content:space-between;margin-bottom:12px}
.lw-log pre {font:inherit;white-space:pre-wrap;padding:10px 12px;border-radius:8px;background:var(--sw-soft);margin-top:4px}
.lw-log h4 {margin-top:10px}
.lw-log footer {font-size:11px;color:var(--sw-muted);margin-top:12px}
.lw-run-status {font-size:12px;color:var(--sw-blue)}
.lw-run-status.completed {color:var(--sw-green)}
.lw-run-status.failed,.lw-log [role=alert] {color:var(--sw-red)}
.lw-run-status.uncertain {color:var(--sw-amber)}

/* Live page and the login / screenshot dialogs. */
.lw-browser-dialog {
  width:min(1280px,94vw);max-width:94vw;max-height:95vh;padding:0;border:1px solid var(--sw-line);
  border-radius:15px;background:var(--sw-bg);box-shadow:0 24px 100px #0004;
}
.lw-browser-dialog::backdrop {background:#15243a66;backdrop-filter:blur(3px)}
.lw-browser-dialog header {position:sticky;top:0;z-index:2;background:var(--sw-bg);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:14px 18px;gap:10px}
.lw-browser-dialog header p {font-size:12px;color:var(--sw-muted);margin-top:4px}
.lw-browser-dialog header>div:last-child {display:flex;gap:8px;flex-wrap:wrap}
.lw-browser-dialog footer {font-size:12px;color:var(--sw-muted);padding:10px 18px}
.lw-browser-dialog>p {padding:0 18px;color:var(--sw-red)}
.lw-stream {position:relative;min-height:0;background:var(--sw-soft);border:1px solid var(--sw-line);border-radius:10px;overflow:hidden;margin:10px 0}
.lw-stream canvas {display:block;width:100%;height:auto}
.lw-stream canvas[data-interactive=true] {cursor:pointer}
.lw-stream[data-stale=true] canvas {opacity:.5;filter:grayscale(.6)}
.lw-stream .lw-frame-notice,.lw-stream .lw-stream-error {
  position:absolute;inset:0 0 auto;margin:0;padding:8px 12px;background:#fff3dd;color:#71551b;pointer-events:none;z-index:1
}
.lw-stream-input {position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;resize:none;padding:0;border:0}
.lw-browser-dialog .lw-stream,.lw-approval .lw-browser-dialog figure {border:0;border-radius:0;margin:0}

/* Site setup */
.lw-agent .lw-site-select,.lw-agent .lw-filter select,.lw-site-form input:not([type=checkbox]),.lw-site-form textarea {
  display:block;width:100%;max-width:100%;padding:8px 10px;border:1px solid var(--sw-line);
  border-radius:8px;background:var(--sw-card);font:inherit;color:var(--sw-ink);text-overflow:ellipsis;
}
.lw-agent .lw-site-select {margin-bottom:12px}
.lw-site-header {justify-content:space-between;gap:10px}
.lw-site-header>div:first-child {flex:1 1 190px}
.lw-site-header p {margin-top:4px}
.lw-agent-list article {border-top:1px solid var(--sw-line);margin-top:14px;padding-top:14px}
.lw-agent-list p {margin-top:4px;color:var(--sw-muted);font-size:12px}
.lw-agent-list .lw-agent-tools {margin-top:8px}
.lw-agent-list [data-selected=true] .lw-agent-eyebrow {color:var(--sw-blue)}
.lw-site-form {display:grid;gap:12px;margin-top:16px;padding-top:14px;border-top:1px solid var(--sw-line)}
.lw-site-form h4 {font-size:14px}
.lw-site-form label {display:grid;gap:5px;font-size:12px;color:var(--sw-body)}
.lw-site-form :is(input,textarea) {font-size:13px;resize:vertical}
.lw-site-form details {border-top:1px solid var(--sw-line);padding-top:10px}
.lw-site-form details label {margin-top:8px}
.lw-site-form summary {font-weight:570}
.lw-site-form details p {margin-top:5px}
.lw-site-form .lw-site-checkbox {display:flex;align-items:center;gap:8px}
.lw-site-form .lw-agent-actions {margin-top:2px}
.lw-selector-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,175px),1fr));gap:4px 10px}
@container lw (min-width:440px) {
  .lw-records :is(.lw-description,.lw-tags) {padding-inline-start:46px}
  .lw-record-head h3 {font-size:15px}
  .lw-records article {padding-block:17px;row-gap:7px}
  .lw-filter {display:flex;flex-wrap:wrap;align-items:center}
  .lw-search {flex:1 1 205px}
  .lw-agent .lw-filter select {width:auto;max-width:45%}
  .lw-active-tags {flex-basis:100%}
}
@container lw (max-width:330px) {
  .lw-masthead {gap:8px;align-items:flex-start}
  .lw-masthead .lw-brand {width:32px;height:32px;border-radius:9px}
  .lw-masthead button {padding:5px 7px;font-size:12px}
  .lw-masthead h2 {font-size:15px}
  .lw-view-switch button {padding:2px 7px;font-size:11.5px}
  .lw-quick-url {padding:2px 3px 2px 8px}
  .lw-quick-url button {padding:3px 8px;font-size:11.5px}
  .lw-browser-tools button,.lw-facets button {font-size:12px;padding:5px 7px}
  .lw-agent-prompt,.lw-site-manager {padding:11px}
  .lw-records article {column-gap:5px;padding:13px 0}
  .lw-records .lw-inspect {max-width:125px;white-space:normal}
  .lw-record-head {align-items:flex-start}
}
@media (prefers-reduced-motion:no-preference) {
  .lw-agent button,.lw-records article {transition:background-color .15s,border-color .15s,color .15s}
  .lw-agent-status:is(.working,.thinking) i {animation:lw-pulse 1.2s infinite}
}
@keyframes lw-pulse {50%{opacity:.35}}
`
