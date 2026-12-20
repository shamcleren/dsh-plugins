// Limit the search affordance to the two-child row emitted by buildPageSearchNode.
// The renderer does not expose field IDs in the DOM.
const searchRow = '.lw-agent [data-genui] [class*="_row "]:has(>label:first-child>input[type=text]:only-child):has(>div:nth-child(2):last-child>button+span[aria-live=polite])'

// The embed also runs outside the full DSH theme (isolated previews and partial host themes).
// Resolve the host palette on .lw-agent first, then provide complete tokens only to our own blocks.
export const genuiStyles = `
.lw-agent [data-genui] {
  --dsw-alias-label-primary:var(--sw-ink);
  --dsw-alias-label-secondary:var(--sw-body);
  --dsw-alias-label-tertiary:var(--sw-muted);
  --dsw-alias-label-caption:var(--sw-muted);
  --dsw-alias-bg-layer-1:var(--sw-bg);
  --dsw-alias-bg-layer-2:var(--sw-bg);
  --dsw-alias-bg-layer-3:var(--sw-soft);
  --dsw-alias-border-l1:var(--sw-divider);
  --dsw-alias-border-l2:var(--sw-line);
  --dsw-alias-state-business-primary:var(--sw-blue);
  --dsw-alias-state-success-primary:var(--sw-green);
  --dsw-alias-state-success-secondary:var(--sw-green);
  --dsw-alias-state-warn-primary:var(--sw-amber);
  --dsw-alias-state-warn-secondary:var(--sw-amber);
  --dsw-alias-state-error-primary:var(--sw-red);
  --dsl-g-shadow-card:none;
  --dsl-g-border-surface:var(--sw-line);
  --dsl-g-font-mega:max(38px,2.35em);
  --dsl-g-font-stat:max(25px,1.65em);
  --dsl-g-font-stat-hero:max(30px,1.9em);
  --dsl-g-font-h2:max(17px,1.14em);
  --dsl-g-font-body:max(14px,1em);
  --dsl-g-radius-pill:7px;
  --dsl-g-zebra:transparent;
  --dsl-g-accent:var(--sw-blue);
  --dsl-g-tint:9%;
  margin:0;line-height:1.55;
}
.lw-agent [data-genui] :is(button,input,select,textarea) {font-family:inherit}
.lw-agent [data-genui] :is(input,select,textarea):not([type=radio],[type=checkbox],[type=range]) {
  background-color:var(--sw-bg);border:1px solid var(--sw-line);border-radius:9px;box-shadow:0 1px 2px #15275805;
}
.lw-agent [data-genui] :is(input[type=text],select) {height:37px}
.lw-agent [data-genui] :is(input,select,textarea):not([type=radio],[type=checkbox],[type=range]):focus {
  outline:none;border-color:var(--sw-blue);box-shadow:var(--sw-focus)
}
.lw-agent [data-genui] input[type=range] {appearance:none;cursor:pointer;height:20px;background:transparent;accent-color:var(--sw-blue)}
.lw-agent [data-genui] input[type=range]::-webkit-slider-runnable-track {height:5px;background:var(--sw-line);border-radius:4px}
.lw-agent [data-genui] input[type=range]::-webkit-slider-thumb {appearance:none;height:16px;width:16px;border-radius:50%;margin-top:-5.5px;border:3px solid var(--sw-bg);background:var(--sw-blue);box-shadow:0 0 0 1px var(--sw-blue),0 2px 4px #141f4820}
.lw-agent [data-genui] input[type=range]:disabled {cursor:default;opacity:.6}
${searchRow}>label {position:relative}
/* Both fields are unlabelled text inputs in the embed. Scope layout to their rows,
   since a flex-basis on a standalone filter would set its height in a column. */
${searchRow} {
  display:grid;grid-template-columns:minmax(0,1fr) fit-content(50%);align-items:center
}
.lw-agent [data-genui] div:has(>fieldset [role=radiogroup])>label:has(>input[type=text]:only-child) {flex:1 1 180px}
${searchRow}>label>input {padding-inline-start:35px}
${searchRow}>label::before {
  content:"";position:absolute;top:11px;left:13px;width:12px;height:12px;border:1.6px solid var(--sw-muted);border-radius:50%;pointer-events:none
}
${searchRow}>label::after {
  content:"";position:absolute;top:23px;left:22px;width:6px;height:1.6px;transform:rotate(45deg);background:var(--sw-muted);pointer-events:none
}
${searchRow}>div {margin:0}
${searchRow}>div>button+span[aria-live=polite] {display:none}
.lw-agent [data-genui] label:has(+div>table)>input[type=text]:only-child,
.lw-agent [data-genui] div:has(>fieldset [role=radiogroup])>label>input[type=text]:only-child {
  background:linear-gradient(var(--sw-muted) 0 0) 12px 12px/14px 1.5px no-repeat,
    linear-gradient(var(--sw-muted) 0 0) 14px 17px/10px 1.5px no-repeat,
    linear-gradient(var(--sw-muted) 0 0) 17px 22px/4px 1.5px no-repeat,var(--sw-soft);
  padding-inline-start:34px;border-color:transparent
}
.lw-agent [data-genui] [role=radiogroup]:has(>label[data-selected]) {
  max-width:100%;padding:3px;gap:3px;border:0;background:var(--sw-soft);border-radius:10px;flex-wrap:wrap;
}
.lw-agent [data-genui] [role=radiogroup]:has(>label[data-selected]) label {border-radius:8px;padding:6px 13px;font-size:13px;line-height:1.55;color:var(--sw-muted)}
.lw-agent [data-genui] [role=radiogroup]:has(>label[data-selected]) label[data-selected] {background:var(--sw-bg);color:var(--sw-blue);box-shadow:0 1px 3px #14263b1c;font-weight:600}
.lw-agent [data-genui] [role=radiogroup] label:has(>input[type=radio]:focus:not(:focus-visible)) {outline:none}
.lw-agent [data-genui] [data-genui-choices] label:has(input:checked) {background:var(--sw-tint)}
.lw-agent [data-genui] [data-genui-choices] input {accent-color:var(--sw-primary)}
.lw-agent [data-genui] [data-genui-choices] button,
.lw-agent [data-genui] button:has(+span[aria-live=polite]) {min-height:37px}
.lw-agent [data-genui] [data-genui-choices] button:disabled,
.lw-agent [data-genui] button:disabled:has(+span[aria-live=polite]) {opacity:1;background:var(--sw-soft);color:var(--sw-muted);border-color:var(--sw-line)}
.lw-agent [data-genui] table {font-size:13px}
.lw-agent [data-genui] table th {background:var(--sw-soft);padding:10px 14px;color:var(--sw-muted)}
.lw-agent [data-genui] table th button {color:inherit;font-weight:580}
.lw-agent [data-genui] th:is([aria-sort=ascending],[aria-sort=descending]) button {color:var(--sw-blue)}
.lw-agent [data-genui] table td {padding:12px 14px;vertical-align:middle}
.lw-agent [data-genui] table tr:has([aria-expanded=true]) td {background:var(--sw-tint);color:var(--sw-ink);border-color:transparent}
.lw-agent [data-genui] td[colspan]:has(button) {background:var(--sw-tint);padding:0 12px 12px}
.lw-agent [data-genui] td[colspan]>div:has(button) {box-shadow:none;border:1px solid var(--sw-divider);gap:10px}
.lw-agent [data-genui] table td[colspan] {font-weight:400}
.lw-agent [data-genui] table td:has(button[aria-expanded]) {padding-inline-start:8px}
.lw-agent [data-genui] td[colspan] [class*="_row "] {display:flex;flex-flow:row wrap;gap:6px}
.lw-agent [data-genui] td[colspan] [class*="_row "]>:is(span,button) {flex:0 1 auto!important}
.lw-agent [data-genui] table td button[aria-expanded] {color:var(--sw-muted);min-width:22px;min-height:22px}
.lw-agent [data-genui] table td button[aria-expanded=true] {color:var(--sw-blue)}
.lw-agent [data-genui] td button[aria-expanded] [data-open] {font-size:0}
.lw-agent [data-genui] td button[aria-expanded] [data-open]::before {content:"";display:block;width:7px;height:7px;transform:rotate(-45deg);border-right:1.5px solid;border-bottom:1.5px solid}
/* Our CSS module pattern retains the local suffix. Keep optional refinements inside the embed. */

.lw-agent [data-genui-entity-card] {
  padding:15px;gap:11px;height:100%;border-radius:13px;background:var(--sw-bg);
  --dsw-static-deepseek-400:#505ccb;--dsw-static-deepseek-450:#4751af;--dsw-static-deepseek-300:#636cc6;
  --dsw-static-blue-450:#2864b3;--dsw-static-green-400:#087c68;--dsw-static-amber-400:#aa671b;
  --dsw-static-red-400:#bb465f;--dsw-static-neutral-bluish-400:#536687
}
.lw-agent [data-genui-entity-card]>div[aria-hidden=true] {width:34px;height:34px;font-size:16px}
.lw-agent [data-genui-entity-card]>div:last-child {align-self:stretch;display:flex;flex-direction:column;gap:9px}
.lw-agent [data-genui-entity-card] h3 {font-size:15px;line-height:34px}
.lw-agent [data-genui-entity-card] dl>div {grid-template-columns:minmax(42px,.5fr) 1fr}
.lw-agent [data-genui-entity-card] dl dt {color:var(--sw-muted)}
.lw-agent [data-genui-entity-card]>div:last-child>div:last-child {margin-top:auto;padding-top:4px}
.lw-agent [data-genui-entity-card] button[data-tone=primary] {color:var(--sw-blue);background:var(--sw-tint);border:0;border-radius:8px;font-weight:570}
.lw-agent [data-genui-entity-card] button[data-tone=primary]:enabled:hover {background:var(--sw-primary);color:white}
@container lw (min-width:720px) {
  .lw-agent [data-genui] [class$="_slide"]:has(>[data-genui-entity-card]) {flex-basis:calc((100% - 2 * var(--gallery-gap)) / 3)}
}
@container lw (min-width:480px) and (max-width:719px) {
  .lw-agent [data-genui] [class$="_slide"]:has(>[data-genui-entity-card]) {flex-basis:calc((100% - var(--gallery-gap)) / 2)}
}
.lw-agent [data-genui] [class$="_gallery"]:has([data-genui-entity-card])>div:first-child {min-height:30px;padding-inline-end:76px}
.lw-agent [data-genui] [class$="_carouselControls"]:has(+div [data-genui-entity-card]) {inset:-42px 0 auto auto}
.lw-agent [data-genui] [class$="_carouselControls"]:has(+div [data-genui-entity-card]) button {
  width:30px;min-width:0;min-height:30px;height:30px;padding:0;inset:0 0 auto auto;transform:none
}
.lw-agent [data-genui] [class$="_carouselControls"]:has(+div [data-genui-entity-card]) [class$="_previous"] {right:37px}
.lw-agent [data-genui] [class$="_reveal"]:empty {display:none}
.lw-agent [data-genui] [class$="_stat"] {background:var(--sw-soft);border-color:transparent;padding:13px 16px}
.lw-agent [data-genui] [class*="_card "] [class$="_stat"] {padding:0;background:none}
.lw-agent [data-genui] [class$="_stat"]:only-child {flex-direction:row;align-items:center;gap:12px;background:var(--sw-soft)}
.lw-agent [data-genui] [class$="_stat"]:only-child [class$="_statValue"] {font-size:22px}
.lw-agent [data-genui] [class$="_grid"]>:is([class$="_gridSpan"],[class*="_card "]) {align-self:stretch}
.lw-agent [data-genui] :is([class$="_hero"],[class*="_hero "]) {
  justify-content:center;padding:18px 20px;box-shadow:none;
  background:linear-gradient(120deg,var(--sw-bg),color-mix(in srgb,var(--hero-tone,var(--sw-blue)) 8%,var(--sw-bg)));
  border-color:color-mix(in srgb,var(--hero-tone,var(--sw-blue)) 16%,var(--sw-bg))
}
.lw-agent [data-genui] [class$="_heroWarning"] {--hero-tone:#ed9417}
.lw-agent [data-genui] [class$="_heroDanger"] {--hero-tone:var(--sw-red)}
.lw-agent [data-genui] [class$="_heroSuccess"] {--hero-tone:var(--sw-green)}
.lw-agent [data-genui] [class$="_heroTop"] {align-items:center}
.lw-agent [data-genui] [class$="_heroLabel"] {color:var(--sw-muted);letter-spacing:.04em}
.lw-agent [data-genui] [class$="_heroSpark"] {max-width:50%;margin-right:12px}
.lw-agent [data-genui] [class$="_heroSpark"] svg {display:block;width:100%;height:28px}
.lw-agent [data-genui] [class$="_heroValue"] {letter-spacing:-.035em}
.lw-agent [data-genui] [class$="_heroTitle"] {font-size:17px;letter-spacing:-.02em}
.lw-agent [data-genui] [class$="_heroSubtitle"] {font-size:13px;color:var(--sw-body)}
.lw-agent [data-genui] [class$="_cellBadge"] {background:var(--sw-tint);border:0;color:var(--sw-blue);padding:2px 9px}
.lw-agent [data-genui] [class*="_cellBadge "] {border-color:transparent}
.lw-agent [data-genui] button[class*="_primary"]:enabled,
.lw-agent [data-genui] [data-genui-choices] button:enabled {background:var(--sw-primary);border-color:transparent;color:white}
.lw-agent [data-genui] button[class*="_primary"]:enabled:hover,
.lw-agent [data-genui] [data-genui-choices] button:enabled:hover {background:#3c47bf}
/* The embedded renderer stacks every row child below 560px. Keep the count
   next to the mode selector and put the filter on its own line. */
@container lw (max-width:560px) {
  .lw-agent [data-genui] div:has(>fieldset [role=radiogroup])>fieldset:has(+span) {flex:0 1 auto!important}
  .lw-agent [data-genui] div:has(>fieldset [role=radiogroup])>span {flex:0 1 auto!important}
}
@container lw (max-width:440px) {
  .lw-agent [data-genui] [class$="_grid"]:has(>[class$="_stat"]:first-child):not(:has(>:not([class$="_stat"]))) {
    grid-template-columns:repeat(auto-fit,minmax(min(100%,76px),1fr))!important
  }
  .lw-agent [data-genui] [class$="_grid"]>[class$="_stat"] {padding:9px;align-self:stretch;justify-content:space-between}
  .lw-agent [data-genui] [class$="_statLabel"] {text-transform:none;letter-spacing:0;font-size:11px}
  .lw-agent [data-genui] [class$="_statValue"] {font-size:20px}
  .lw-agent [data-genui] [class$="_donut"] {flex-wrap:wrap;justify-content:center}
  .lw-agent [data-genui] [class$="_donutLegend"] {flex:1 0 min(100%,145px)}
  .lw-agent [data-genui] [class$="_donutPct"] {margin-inline-start:auto}
  .lw-agent [data-genui] div:has(>table)>table tr>:is(th,td) {min-width:4.1em;font-size:12px}
  .lw-agent [data-genui] div:has(>table)>table tr>:first-child:has(button[aria-expanded]) {min-width:9em}
  .lw-agent [data-genui] div:has(>table)>table th {white-space:nowrap}
  .lw-agent [data-genui] :is([class$="_cellBadge"],[class*="_cellBadge "]) {padding-inline:5px;white-space:nowrap}
  .lw-agent [data-genui] div:has(>table)>table tr>:is(th,td):not([colspan]) {padding-inline:6px}
  .lw-agent [data-genui] [role=radiogroup]:has(>label[data-selected]) label {padding:5px 8px;font-size:12px}
  .lw-agent [data-genui] :is([class$="_hero"],[class*="_hero "]) {padding:15px}
  .lw-agent [data-genui] :is([class$="_stat"],table th,table td) {padding:9px 10px}
  .lw-agent [data-genui] {--dsl-g-font-mega:32px;--dsl-g-gap-lg:13px;--dsl-g-gap-md:9px}
}
@container lw (max-width:297px) {
  .lw-agent [data-genui] [role=radiogroup]:has(>label[data-selected]):has(>label:nth-child(4):last-child) {
    display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-self:stretch
  }
}
`
