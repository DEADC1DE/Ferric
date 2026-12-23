import { escapeHtml, parseIrcToHtml } from "./utils/ircColors.js";
import { t } from "./i18n/index.js";
import { NICK_FORMATS, NICK_FORMAT_CUSTOM_MAX, formatNick, DEFAULT_NICK_FORMAT_CUSTOM } from "./nickFormat.js";

// Preview of the nickname format. Formatting codes in a custom pattern are rendered as IRC styles.
export function nickPreviewHtml(nickFormat, nickCustom, uiStyle) {
  const raw = `@${formatNick("Pixel", nickFormat, nickCustom, uiStyle === "modern-fluent")}`;
  return parseIrcToHtml(raw);
}

// Own settings layout for Ferric: task groups instead of a category tree, cards,
// switches and plain-language descriptions. Page ids stay stable for saved state and tests.

const THEME_PRESETS = [
  { id: "nachtglas", style: "nachtglas", theme: "dark", bg: "linear-gradient(135deg, #2b2730 55%, #f7bda9 55%)" },
  { id: "modern-fluent-dark", style: "modern-fluent", theme: "dark", bg: "linear-gradient(135deg, #1a1b1e 55%, #fb923c 55%)" },
  { id: "modern-fluent-light", style: "modern-fluent", theme: "light", bg: "linear-gradient(135deg, #fbfbfb 55%, #c2410c 55%)" },
  { id: "fluent-dark", style: "fluent", theme: "dark", bg: "linear-gradient(135deg, #1c1f24 55%, #0078d4 55%)" },
  { id: "fluent-light", style: "fluent", theme: "light", bg: "linear-gradient(135deg, #f3f5f8 55%, #0067c0 55%)" },
  { id: "classic-dark", style: "classic", theme: "dark", bg: "linear-gradient(135deg, #000000 55%, #1f78d1 55%)" },
  { id: "classic-light", style: "classic", theme: "light", bg: "linear-gradient(135deg, #ffffff 55%, #35689d 55%)" },
];

export const OPTIONS_GROUPS = [
  { id: "general", pages: ["display", "themes", "display-colors", "display-rss", "display-options"] },
  { id: "chat", pages: ["irc", "irc-options", "irc-messages", "irc-catcher", "irc-logging", "irc-flood", "mouse", "mouse-drop"] },
  { id: "connection", pages: ["connect-options", "connect-proxy", "connect-identd", "connect-local", "advanced"] },
];

const PAGE_ICONS = {
  display: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>',
  themes: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><circle cx="17" cy="17" r="4"/>',
  "display-colors": '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/>',
  "display-rss": '<path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1.5" fill="currentColor" stroke="none"/>',
  "display-options": '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 2.5 15 0 18M12 3c-2.5 2.5-2.5 15 0 18"/>',
  irc: '<path d="M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
  "irc-options": '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  "irc-messages": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  "irc-catcher": '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  "irc-logging": '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h7"/>',
  "irc-flood": '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  mouse: '<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 7v4"/>',
  "mouse-drop": '<path d="M12 3v12M8 11l4 4 4-4M4 19h16"/>',
  "connect-options": '<path d="M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0z"/><path d="M12 17v4"/>',
  "connect-proxy": '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.3 11l7.4-4M8.3 13l7.4 4"/>',
  "connect-identd": '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.5-1.5 1.5-2 3-2s2.5.5 3 2M15 10h3M15 14h3"/>',
  "connect-local": '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  advanced: '<path d="M8 4l-4 8 4 8M16 4l4 8-4 8"/>',
};

function pageIcon(id) {
  const body = PAGE_ICONS[id] || '<circle cx="12" cy="12" r="8"/>';
  return `<svg class="os-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function groupForPage(pageId) {
  return OPTIONS_GROUPS.find((group) => group.pages.includes(pageId));
}

function isPage(pageId) {
  return !!groupForPage(pageId);
}

export function optionsPageLabel(id) {
  const group = groupForPage(id);
  if (!group) return "";
  return `${t(`settings.group.${group.id}`)} › ${t(`settings.page.${id}.title`)}`;
}

function toggleMarkup(title, note, attrs, checked, disabled = false) {
  return `<label class="os-toggle${disabled ? " is-disabled" : ""}">
    <span class="os-toggle-text">
      <span class="os-toggle-title">${escapeHtml(title)}</span>
      ${note ? `<span class="os-row-desc">${escapeHtml(note)}</span>` : ""}
    </span>
    <input type="checkbox" ${attrs}${checked ? " checked" : ""}${disabled ? " disabled" : ""} />
  </label>`;
}

function optToggle(p, key, labelKey, opts = {}) {
  const checked = opts.checked !== undefined ? opts.checked : !!p[key];
  return toggleMarkup(opts.title ?? t(labelKey), opts.note ?? "", `data-opt="${key}"${opts.id ? ` id="${opts.id}"` : ""}`, checked, opts.disabled);
}

function idToggle(id, title, checked, opts = {}) {
  return toggleMarkup(title, opts.note ?? "", `id="${id}"`, !!checked, opts.disabled);
}

function radioMarkup(name, value, label, checked, optKey = "") {
  return `<label class="os-choice"><input type="radio" name="${name}" value="${value}"${optKey ? ` data-opt="${optKey}"` : ""}${checked ? " checked" : ""} /><span>${escapeHtml(label)}</span></label>`;
}

function card(title, body, opts = {}) {
  return `<section class="os-card${opts.className ? ` ${opts.className}` : ""}">
    <div class="os-card-head">
      <div class="os-card-title">${escapeHtml(title)}</div>
      ${opts.desc ? `<div class="os-card-desc">${escapeHtml(opts.desc)}</div>` : ""}
    </div>
    <div class="os-card-body">${body}</div>
  </section>`;
}

function fieldBlock(label, control, opts = {}) {
  return `<label class="os-field${opts.row ? " is-row" : ""}">
    <span class="os-field-label">${escapeHtml(label)}</span>
    ${control}
    ${opts.note ? `<span class="os-field-note">${escapeHtml(opts.note)}</span>` : ""}
  </label>`;
}

function inlineField(toggleHtml, inputHtml, unit = "") {
  return `<div class="os-inline-field">${toggleHtml}${inputHtml}${unit ? `<span class="os-unit">${escapeHtml(unit)}</span>` : ""}</div>`;
}

function subhead(text) {
  return `<div class="os-subhead">${escapeHtml(text)}</div>`;
}

function renderDisplayPage(ctx) {
  const p = ctx.p;
  const s = ctx.state;
  return `
    ${card(t("settings.secAppearance"), `
      <div class="os-action">
        <div class="os-action-text">
          <div class="os-action-title">${escapeHtml(t("settings.appearanceThemes"))}</div>
          <div class="os-row-desc">${escapeHtml(t("settings.appearanceThemesDesc"))}</div>
        </div>
        <button type="button" class="btn btn-secondary" data-goto-page="themes">${escapeHtml(t("settings.page.themes.title"))}</button>
      </div>
      <div class="os-action">
        <div class="os-action-text">
          <div class="os-action-title">${escapeHtml(t("settings.appearanceColors"))}</div>
          <div class="os-row-desc">${escapeHtml(t("settings.appearanceColorsDesc"))}</div>
        </div>
        <button type="button" class="btn btn-secondary" data-goto-page="display-colors">${escapeHtml(t("settings.page.display-colors.title"))}</button>
      </div>
    `)}
    ${ctx.glass ? card(t("glass.background"), `<div class="glass-grid">${ctx.glass.previews.map(({ id, url }) => `
      <button type="button" data-glass-background="${id}" aria-pressed="${id === ctx.glass.active}">
        <span class="glass-preview"${url ? ` style="background-image: url('${escapeHtml(url)}')"` : ""}></span>
        <span>${escapeHtml(t(`glass.${id}`))}</span>
      </button>`).join("")}</div>
      ${[["blur", ctx.glass.blur], ["dim", ctx.glass.dim]].map(([name, value]) => `
      <label class="glass-slider glass-${name}"><span>${escapeHtml(t(`glass.${name}`))}</span>
        <input type="range" id="options-glass-${name}" min="0" max="100" step="5" value="${value}">
        <output>${value} %</output>
      </label>`).join("")}
      <div class="glass-own">
        <button type="button" class="btn btn-secondary" id="options-glass-pick">${escapeHtml(t("glass.pick"))}</button>
        <input type="file" id="options-glass-file" accept="image/jpeg,image/png,image/webp" hidden>
        <span class="glass-own-error" role="alert">${ctx.glass.error ? escapeHtml(t("glass.ownFailed")) : ""}</span>
      </div>`) : ""}
    ${card(t("settings.secWindow"), [
      idToggle("options-follow-system", t("opt.followWindowsDarkMode"), ctx.followSystemTheme),
      idToggle("options-dark-mode", t("opt.darkMode"), Boolean(ctx.glass) || ctx.activeTheme === "dark", { disabled: Boolean(ctx.glass) || ctx.followSystemTheme }),
      idToggle("options-show-nicklist", t("opt.showNickList"), !!s.showNicklist),
      idToggle("options-show-nicklist-avatars", t("opt.showNicklistAvatars"), !!s.showNicklistAvatars),
      idToggle("options-show-chat-avatars", t("opt.showChatAvatars"), !!s.showChatAvatars),
      idToggle("options-log-columns", t("opt.logColumns"), !!s.logColumns),
      idToggle("options-show-switchbar", t("opt.showSwitchbar"), !!s.showSwitchbar),
      idToggle("options-show-server-badges", t("opt.showServerBadges"), !!s.showServerBadges),
      idToggle("options-show-channel-badges", t("opt.showChannelBadges"), !!s.showChannelBadges),
    ].join(""))}
    ${card(t("settings.secSystem"), [
      optToggle(p, "minimizeToTray", "opt.minimizeToTray"),
      optToggle(p, "optimizeRemoteGui", "opt.optimizeRemoteGui", { note: t("opt.optimizeRemoteGuiHint") }),
    ].join(""))}
  `;
}

function renderThemesPage(ctx) {
  const cards = THEME_PRESETS.map((preset) => {
    const active = ctx.uiStyleName === preset.style && (ctx.glass || ctx.activeTheme === preset.theme);
    return `<button type="button" class="os-theme-card${active ? " is-active" : ""}" data-theme-style="${preset.style}" data-theme-mode="${preset.theme}">
      <span class="os-theme-preview" style="background: ${preset.bg};"></span>
      <span class="os-theme-text">
        <span class="os-theme-title">${escapeHtml(t(`theme.${preset.id}.title`))}</span>
        <span class="os-theme-sub">${escapeHtml(t(`theme.${preset.id}.sub`))}</span>
      </span>
    </button>`;
  }).join("");
  return `
    ${card(t("settings.secTheme"), `<div class="os-theme-grid">${cards}</div>`)}
    ${card(t("settings.secThemeMode"), toggleMarkup(t("opt.followSystemDarkMode"), "", 'id="options-themes-follow-system"', ctx.followSystemTheme))}
  `;
}

function renderColorsPage(ctx) {
  return card(t("opt.colorSchemes"), `
    <p class="os-lead">${escapeHtml(t("opt.configureColorsForChatMessagesEventsNicknameList"))}</p>
    <div class="os-color-panel">
      <div class="os-scheme-chip">
        <span class="os-scheme-label">${escapeHtml(t("settings.colorsCurrent"))}</span>
        <strong id="lbl-active-scheme">${escapeHtml(ctx.activeSchemeName || "")}</strong>
      </div>
      <button type="button" class="btn btn-primary" id="btn-open-colors-modal">${escapeHtml(t("settings.openColors"))}</button>
    </div>
  `);
}

function renderRssPage(ctx) {
  const p = ctx.p;
  const option = (value, label, selected) => `<option value="${value}"${selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
  const counts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => option(String(n), String(n), String(p.rssCount || "3") === String(n))).join("");
  const intervals = [["5", "opt.5Minutes"], ["15", "opt.15Minutes"], ["30", "opt.30Minutes"], ["60", "opt.60Minutes"]]
    .map(([value, key]) => option(value, t(key), p.rssInterval === value || (!p.rssInterval && value === "15"))).join("");
  return `
    ${card(t("settings.secTicker"), toggleMarkup(t("settings.rssEnable"), "", 'data-opt="rssEnabled"', !!p.rssEnabled))}
    ${card(t("settings.secFeeds"), `
      ${fieldBlock(t("settings.rssUrls"), `<textarea data-opt="rssUrls" class="form-input os-textarea" rows="4" spellcheck="false">${escapeHtml(p.rssUrls || "")}</textarea>`, { note: t("settings.rssUrlsHint") })}
      <div class="os-form-grid">
        <label for="opt-rssCount">${escapeHtml(t("opt.headlinesPerSetColon"))}</label>
        <select id="opt-rssCount" data-opt="rssCount" class="form-input">${counts}</select>
        <label for="opt-rssMode">${escapeHtml(t("opt.tickerColon"))}</label>
        <select id="opt-rssMode" data-opt="rssMode" class="form-input">
          ${option("fixed", t("opt.fixedSet"), p.rssMode !== "scroll")}
          ${option("scroll", t("opt.scrolling"), p.rssMode === "scroll")}
        </select>
        <label for="opt-rssInterval">${escapeHtml(t("opt.refreshIntervalColon"))}</label>
        <select id="opt-rssInterval" data-opt="rssInterval" class="form-input">${intervals}</select>
      </div>
    `)}
    ${card(t("settings.secRefresh"), `
      <div class="os-action">
        <div class="os-action-text"><span id="rss-options-status" class="os-status-text">${escapeHtml(ctx.rssStatus || "")}</span></div>
        <button type="button" class="btn btn-secondary" id="btn-rss-fetch-now">${escapeHtml(t("opt.refreshFeedsNow"))}</button>
      </div>
    `)}
  `;
}

function renderLanguagePage(ctx) {
  const choice = ctx.languageChoice || "auto";
  const langs = ctx.languages.map((lang) => {
    const label = lang.builtIn ? lang.name : t("opt.languagePercent", { name: lang.name, percent: Math.floor(lang.complete * 100) });
    return `<option value="${lang.code}"${choice === lang.code ? " selected" : ""}>${escapeHtml(label)}</option>`;
  }).join("");
  const hasCustom = ctx.languages.some((l) => !l.builtIn && l.code === ctx.language);
  return card(t("opt.language"), `
    <div class="os-form-grid">
      <label for="options-language">${escapeHtml(t("opt.languageColon"))}</label>
      <select id="options-language" class="form-input">
        <option value="auto"${choice === "auto" ? " selected" : ""}>${escapeHtml(t("opt.languageAuto"))}</option>
        ${langs}
      </select>
    </div>
    <p class="os-field-note os-indent">${escapeHtml(t("opt.languageHint"))}</p>
    <div class="os-language-buttons">
      <button type="button" class="btn btn-secondary" id="options-language-import"${ctx.isTauri ? "" : " disabled"}>${escapeHtml(t("opt.languageImport"))}</button>
      <button type="button" class="btn btn-secondary" id="options-language-template"${ctx.isTauri ? "" : " disabled"}>${escapeHtml(t("opt.languageTemplate"))}</button>
      ${hasCustom ? `<button type="button" class="btn btn-secondary" id="options-language-remove">${escapeHtml(t("opt.languageRemove"))}</button>` : ""}
    </div>
    ${ctx.state.languageNotice ? `<div class="os-notice">${escapeHtml(ctx.state.languageNotice)}</div>` : ""}
  `);
}

function renderChatPage(ctx) {
  const p = ctx.p;
  const nickFormat = NICK_FORMATS.includes(p.nickFormat) ? p.nickFormat : "auto";
  const nickCustom = p.nickFormatCustom || DEFAULT_NICK_FORMAT_CUSTOM;
  const nickFormatOptions = NICK_FORMATS.map((id) =>
    `<option value="${id}"${nickFormat === id ? " selected" : ""}>${escapeHtml(t(`settings.nickFormat_${id}`))}</option>`
  ).join("");
  return `
    ${card(t("settings.secPrefix"), [
      optToggle(p, "prefixOwnMessages", "opt.ownMessages"),
      optToggle(p, "prefixShowModes", "opt.showModes"),
    ].join(""))}
    ${card(t("settings.secNickFormat"), `
      <div class="os-form-grid">
        <label for="opt-nickFormat">${escapeHtml(t("settings.nickFormatLabel"))}</label>
        <select id="opt-nickFormat" class="form-input" data-opt="nickFormat">${nickFormatOptions}</select>
      </div>
      ${nickFormat === "custom" ? fieldBlock(t("settings.nickFormatCustomLabel"), `<input id="opt-nickFormatCustom" class="form-input os-mono" type="text" maxlength="${NICK_FORMAT_CUSTOM_MAX}" data-opt="nickFormatCustom" value="${escapeHtml(nickCustom)}" placeholder="[{nick}]" />`, { note: t("settings.nickFormatCustomHint") }) : ""}
      <div class="os-nick-preview" aria-live="polite">
        <span class="os-preview-nick">${nickPreviewHtml(nickFormat, nickCustom, ctx.activeUiStyle)}</span>
        <span class="os-preview-text">${escapeHtml(t("settings.nickFormatSample"))}</span>
      </div>
    `)}
    ${card(t("settings.secQueries"), [
      optToggle(p, "queryWhoisOnOpen", "opt.whoisOnOpen"),
      optToggle(p, "queryAutoKeyx", "opt.dh1080KeyExchangeOnOpen"),
      optToggle(p, "queryFocusOnOpen", "opt.focusQueryOnOpen"),
    ].join(""))}
    ${card(t("settings.secChannels"), [
      optToggle(p, "channelAutoJoinOnInvite", "opt.autoJoinOnInvite"),
      optToggle(p, "channelRejoinWhenKicked", "opt.rejoinWhenKicked"),
      optToggle(p, "channelRejoinOnConnect", "opt.rejoinOnConnect"),
      optToggle(p, "channelKeepOpenOnKickQuit", "opt.keepOpenOnKickQuit"),
      optToggle(p, "channelKeepOpenOnPart", "opt.keepOpenOnPart"),
    ].join(""))}
    ${card(t("settings.secActive"), [
      optToggle(p, "showActiveAway", "opt.away"),
      optToggle(p, "showActiveCtcp", "opt.ctcp"),
      optToggle(p, "showActiveInvite", "opt.invite"),
      optToggle(p, "showActiveNotice", "opt.notice"),
      optToggle(p, "showActiveQuery", "opt.query"),
      optToggle(p, "showActiveWhois", "opt.whois"),
    ].join(""))}
  `;
}

function renderBehaviorPage(ctx) {
  const p = ctx.p;
  return `
    ${card(t("settings.secShow"), [
      optToggle(p, "showShortJoinsParts", "opt.shortJoinsAndParts"),
      optToggle(p, "showUserAddresses", "opt.userAddresses"),
      optToggle(p, "showNicknamesOnJoin", "opt.nicknamesOnJoin"),
    ].join(""))}
    ${card(t("settings.secNotify"), [
      optToggle(p, "flashChannel", "opt.channel"),
      optToggle(p, "flashChat", "opt.chat"),
      optToggle(p, "flashQuery", "opt.query"),
      optToggle(p, "eventsSound", "opt.playSoundForQueryMessages"),
      optToggle(p, "eventsFlash", "opt.flashIconOnActivity"),
    ].join(""))}
    ${card(t("settings.secBehavior"), [
      optToggle(p, "skipMotdOnConnect", "opt.skipMOTDOnConnect"),
      optToggle(p, "hidePingPong", "opt.hidePingPongEvent"),
      optToggle(p, "cancelAwayOnActivity", "opt.cancelAwayOnActivity"),
      optToggle(p, "hideAwayReminders", "opt.hideAwayReminders"),
      optToggle(p, "sendTypingNotifications", "opt.sendTypingNotifications"),
    ].join(""))}
    ${card(t("settings.secAutoAway"), `
      ${optToggle(p, "autoAwayEnabled", "opt.autoAwayEnabled")}
      <div class="os-form-grid">
        <label for="opt-autoAwayMinutes">${escapeHtml(t("opt.autoAwayMinutes"))}</label>
        <input id="opt-autoAwayMinutes" class="form-input os-input-sm" type="number" min="1" max="1440" data-opt="autoAwayMinutes" value="${escapeHtml(String(p.autoAwayMinutes ?? "15"))}" />
        <label for="opt-autoAwayMessage">${escapeHtml(t("opt.autoAwayMessage"))}</label>
        <input id="opt-autoAwayMessage" class="form-input" type="text" maxlength="400" data-opt="autoAwayMessage" value="${escapeHtml(p.autoAwayMessage ?? "Away")}" />
      </div>
      <p class="os-field-note os-indent">${escapeHtml(t("opt.autoAwayHint"))}</p>
    `)}
  `;
}

function renderMessagesPage(ctx) {
  const p = ctx.p;
  return `
    ${card(t("settings.secTimestamp"), `
      ${optToggle(p, "timestampEvents", "opt.timestampEventsColon")}
      ${fieldBlock(t("settings.timestampFormat"), `<input class="form-input os-mono" type="text" data-opt="timestampFormat" value="${escapeHtml(p.timestampFormat)}" />`, { note: t("opt.tokensHHHhNnSsAndMsForMilliseconds3DigitsEGHHNnS") })}
    `)}
    ${card(t("settings.secHistory"), `
      ${fieldBlock(t("opt.scrollbackLinesOpenBuffer200To2000Colon"), `<input id="opt-scrollbackLines" class="form-input os-input-sm" type="number" min="200" max="2000" step="100" data-opt="scrollbackLines" value="${escapeHtml(String(p.scrollbackLines))}" />`, { row: true })}
    `)}
    ${card(t("settings.secFormatting"), `
      ${subhead(t("opt.stripCodesFromIncomingMessagesColon"))}
      ${optToggle(p, "stripColor", "opt.color")}
      ${optToggle(p, "stripOther", "opt.other")}
      ${inlineField(optToggle(p, "stripIfMoreThan", "opt.ifMoreThanColon"), `<input class="form-input os-input-sm" type="text" maxlength="4" data-opt="stripThreshold" value="${escapeHtml(p.stripThreshold)}" />`)}
      <div class="os-form-grid">
        <label for="opt-ctcpFingerReply">${escapeHtml(t("opt.ctcpFingerReplyColon"))}</label>
        <input id="opt-ctcpFingerReply" class="form-input" type="text" data-opt="ctcpFingerReply" value="${escapeHtml(p.ctcpFingerReply)}" />
        <label for="opt-quitMessage">${escapeHtml(t("opt.quitMessageColon"))}</label>
        <input id="opt-quitMessage" class="form-input" type="text" data-opt="quitMessage" value="${escapeHtml(p.quitMessage)}" />
      </div>
      ${optToggle(p, "splitLongMessages", "opt.splitLongChannelQueryMessages")}
      ${optToggle(p, "utf8EncodeDecode", "opt.utf8EncodeDecodeMessages")}
    `)}
  `;
}

function renderLinksPage(ctx) {
  const p = ctx.p;
  return `
    ${card(t("settings.secLinkDetect"), [
      optToggle(p, "catchUrls", "opt.urls"),
      optToggle(p, "catchEmails", "opt.emails"),
    ].join(""))}
    ${card(t("settings.secChatLinks"), [
      optToggle(p, "chatLinkSupport", "opt.enableChatLinkSupport"),
      optToggle(p, "chatLinkConfirmRequests", "opt.confirmRequests"),
      optToggle(p, "warnOpenUrl", "opt.showWarningWhenOpeningAURL"),
    ].join(""))}
    ${card(t("settings.secPending"), [
      optToggle(p, "unmarkedPlaceTop", "opt.placeAtTopOfList"),
      optToggle(p, "unmarkedDeleteOnExit", "opt.deleteOnExit"),
    ].join(""))}
    ${card(t("settings.secSending"), optToggle(p, "onSendDescription", "opt.sendDescription"))}
  `;
}

function renderLoggingPage(ctx) {
  const p = ctx.p;
  const period = (value, key) => `<option value="${value}"${p.logDatePeriod === value ? " selected" : ""}>${escapeHtml(t(key))}</option>`;
  return `
    ${card(t("settings.secLogging"), [
      optToggle(p, "logEnabled", "opt.enableChatLogging"),
      optToggle(p, "logChannel", "opt.logChannels"),
      optToggle(p, "logQuery", "opt.logQueries"),
      optToggle(p, "logStatus", "opt.logStatus"),
      optToggle(p, "logLockFiles", "opt.lockLogFiles"),
      optToggle(p, "logStripCodes", "opt.stripCodes"),
      optToggle(p, "logLineColors", "opt.lineColors"),
    ].join(""))}
    ${card(t("settings.secLogFiles"), `
      ${inlineField(optToggle(p, "logTrim", "opt.trimLogFilesToColon"), `<input class="form-input os-input-sm" type="text" data-opt="logTrimSize" value="${escapeHtml(p.logTrimSize)}" />`, t("opt.kb"))}
      ${inlineField(optToggle(p, "logTimestamp", "opt.timestampLogsColon"), `<input class="form-input os-mono os-input-md" type="text" data-opt="logTimestampFormat" value="${escapeHtml(p.logTimestampFormat)}" />`)}
      ${inlineField(optToggle(p, "logDateFilenames", "opt.dateFilenamesColon"), `<select class="form-input os-input-md" data-opt="logDatePeriod">
        ${period("None", "opt.none")}${period("By Day", "opt.byDay")}${period("By Week", "opt.byWeek")}${period("By Month", "opt.byMonth")}${period("By Year", "opt.byYear")}
      </select>`)}
      <div class="os-sub-item">${optToggle(p, "logDateExceptStatus", "opt.exceptStatusWindows")}</div>
      ${optToggle(p, "logIncludeNetwork", "opt.includeNetwork")}
      <div class="os-sub-item">${optToggle(p, "logMakeFolder", "opt.makeFolder")}</div>
      ${fieldBlock(t("opt.logsFolderColon"), `<input id="opt-logFolder" class="form-input" type="text" data-opt="logFolder" value="${escapeHtml(p.logFolder)}" />`)}
    `)}
    ${card(t("settings.secLogReload"), `
      <div class="os-action">
        <div class="os-action-text">
          <div class="os-action-title">${escapeHtml(t("opt.automaticLogReloadOptions"))}</div>
          <div class="os-row-desc">${escapeHtml(t("settings.logReloadDesc"))}</div>
        </div>
        <button type="button" class="btn btn-secondary" data-subdialog="LoggingOptions">${escapeHtml(t("settings.logReloadButton"))}</button>
      </div>
    `)}
  `;
}

function renderFloodPage(ctx) {
  const p = ctx.p;
  const threshold = (control, unit) => `${control}<span class="os-unit">${escapeHtml(unit)}</span>`;
  return `
    ${card(t("settings.secFloodBasic"), [
      optToggle(p, "floodEnable", "opt.enableFloodProtection"),
      optToggle(p, "floodShowStatusActive", "opt.showStatusInActiveWindow"),
    ].join(""))}
    ${card(t("settings.secFloodLimits"), `
      <div class="os-threshold-grid">
        <label>${escapeHtml(t("opt.triggerCheckAfterColon"))}</label>
        ${threshold(`<input class="form-input" type="text" data-opt="floodTriggerBytes" value="${escapeHtml(p.floodTriggerBytes)}" />`, t("opt.bytes"))}
        <label>${escapeHtml(t("opt.bufferSizeColon"))}</label>
        ${threshold(`<input class="form-input" type="text" data-opt="floodBufferSize" value="${escapeHtml(p.floodBufferSize)}" />`, t("opt.lines"))}
        <label>${escapeHtml(t("opt.linesPerUserColon"))}</label>
        ${threshold(`<input class="form-input" type="text" data-opt="floodLinesPerUser" value="${escapeHtml(p.floodLinesPerUser)}" />`, t("opt.lines"))}
        <label>${escapeHtml(t("opt.ignoreUserForColon"))}</label>
        ${threshold(`<input class="form-input" type="text" data-opt="floodIgnoreSeconds" value="${escapeHtml(p.floodIgnoreSeconds)}" />`, t("opt.seconds"))}
      </div>
    `)}
    ${card(t("settings.secFloodMore"), [
      optToggle(p, "floodLimitCtcp", "opt.limitCTCPReplies"),
      optToggle(p, "floodLimitWhois", "opt.limitWhoisRequests"),
      optToggle(p, "floodLimitQuery", "opt.limitQueryWindows"),
      optToggle(p, "floodQueueOp", "opt.queueOpCommands"),
      optToggle(p, "floodQueueOwn", "opt.queueOwnMessages"),
    ].join(""))}
  `;
}

function renderMousePage(ctx) {
  const byId = (id) => ctx.mouseTargets.find((target) => target.id === id);
  const row = (spec) => `<label class="os-field is-row">
    <span class="os-field-label">${escapeHtml(t(spec.labelKey))}</span>
    <span class="os-field-control">
      <input class="form-input os-mono" type="text" maxlength="200" spellcheck="false" data-mouse-target="${spec.id}" value="${escapeHtml(ctx.readMouseDblclick(spec.id))}" />
      ${spec.used ? "" : `<span class="os-field-note">${escapeHtml(t("opt.notUsedByFerricYet"))}</span>`}
    </span>
  </label>`;
  return `
    ${card(t("settings.secMouseWindow"), ["status", "query", "channel", "message"].map((id) => row(byId(id))).join(""))}
    ${card(t("settings.secMouseNick"), ["nicklist", "notify"].map((id) => row(byId(id))).join(""))}
    <p class="os-footnote">${escapeHtml(t("settings.mouseHint"))}</p>
  `;
}

function renderDropPage(ctx) {
  return `
    ${card(t("settings.secDropRules"), `
      <div class="os-card-body-inner">
        ${radioMarkup("drop-mode", "normal", t("opt.noModifier"), ctx.selectedDropRules === "normal")}
        ${radioMarkup("drop-mode", "shift", t("opt.shift"), ctx.selectedDropRules === "shift")}
      </div>
      ${fieldBlock(t("opt.dropCommandRules"), `<textarea id="options-drop-rules" class="form-input os-textarea os-mono" rows="6" spellcheck="false" aria-label="${escapeHtml(t("opt.dropCommandRules"))}">${escapeHtml(ctx.readDropRules(ctx.selectedDropRules))}</textarea>`)}
      <p class="os-field-note os-indent">${escapeHtml(t("opt.rulesAreSavedButFileDropCommandsAreNotSupportedY"))}</p>
    `)}
  `;
}

function renderConnectionPage(ctx) {
  const p = ctx.p;
  return `
    ${card(t("settings.secStartup"), [
      optToggle(p, "connectOnStartup", "opt.connectOnStartup"),
      optToggle(p, "reconnectOnDisconnect", "opt.reconnectOnDisconnect"),
      optToggle(p, "showConnectOnStartup", "opt.showConnectOnStartup"),
      optToggle(p, "moveToTopOnConnect", "opt.moveToTopOnConnect"),
      optToggle(p, "checkConnectionTimeout", "opt.checkConnectionTimeOut"),
    ].join(""))}
    ${card(t("settings.secSession"), [
      optToggle(p, "preserveNicknames", "opt.preserveNicknames"),
      optToggle(p, "useInvisibleMode", "opt.useInvisibleMode"),
    ].join(""))}
    ${card(t("settings.secPorts"), `
      ${fieldBlock(t("opt.defaultPortColon"), `<input id="opt-defaultPort" class="form-input os-input-sm" type="text" maxlength="5" data-opt="defaultPort" value="${escapeHtml(p.defaultPort)}" />`, { row: true })}
      <div class="os-action">
        <div class="os-action-text">
          <div class="os-action-title">${escapeHtml(t("opt.portConfiguration"))}</div>
          <div class="os-row-desc">${escapeHtml(t("opt.standardPorts6667PlainText6697SSL"))}</div>
        </div>
        <button type="button" class="btn btn-secondary" data-subdialog="Ports">${escapeHtml(t("settings.portsButton"))}</button>
      </div>
      <div class="os-action">
        <div class="os-action-text">
          <div class="os-action-title">${escapeHtml(t("opt.sslConfiguration"))}</div>
          <div class="os-row-desc">${escapeHtml(t("settings.sslDesc"))}</div>
        </div>
        <button type="button" class="btn btn-secondary" data-subdialog="SSL">${escapeHtml(t("settings.sslButton"))}</button>
      </div>
    `)}
    ${card(t("settings.secRetry"), `
      <div class="os-action">
        <div class="os-action-text">
          <div class="os-action-title">${escapeHtml(t("opt.connectionRetry"))}</div>
          <div class="os-row-desc">${escapeHtml(t("settings.retryDesc"))}</div>
        </div>
        <button type="button" class="btn btn-secondary" data-subdialog="Retry">${escapeHtml(t("settings.retryButton"))}</button>
      </div>
    `)}
    ${card(t("settings.secPerform"), `
      <div class="os-action">
        <div class="os-action-text">
          <div class="os-action-title">${escapeHtml(t("opt.performOnConnect"))}</div>
          <div class="os-row-desc">${escapeHtml(t("settings.performDesc"))}</div>
        </div>
        <button type="button" class="btn btn-secondary" data-subdialog="Perform">${escapeHtml(t("settings.performButton"))}</button>
      </div>
    `)}
  `;
}

function renderProxyPage(ctx) {
  const p = ctx.p;
  const sel = (value, label, current) => `<option value="${value}"${current === value ? " selected" : ""}>${escapeHtml(label)}</option>`;
  return `
    ${card(t("settings.secProxy"), `
      <div class="os-form-grid">
        <label for="opt-proxyConnection">${escapeHtml(t("opt.connectionColon"))}</label>
        <select id="opt-proxyConnection" class="form-input" data-opt="proxyConnection">
          ${sel("None", t("opt.none"), p.proxyConnection)}${sel("Server", t("opt.server"), p.proxyConnection)}${sel("DCC", t("opt.dcc"), p.proxyConnection)}${sel("Both", t("opt.both"), p.proxyConnection)}
        </select>
        <label for="opt-proxyProtocol">${escapeHtml(t("opt.protocolColon"))}</label>
        <select id="opt-proxyProtocol" class="form-input" data-opt="proxyProtocol">
          ${sel("Socks4", t("opt.socks4"), p.proxyProtocol)}${sel("Socks5", t("opt.socks5"), p.proxyProtocol)}${sel("Proxy", t("opt.proxy"), p.proxyProtocol)}
        </select>
        <label for="opt-proxyHostname">${escapeHtml(t("opt.hostnameColon"))}</label>
        <input id="opt-proxyHostname" class="form-input" type="text" maxlength="255" data-opt="proxyHostname" value="${escapeHtml(p.proxyHostname)}" />
        <label for="opt-proxyPort">${escapeHtml(t("opt.portColon"))}</label>
        <input id="opt-proxyPort" class="form-input os-input-sm" type="text" maxlength="5" data-opt="proxyPort" value="${escapeHtml(p.proxyPort)}" />
        <label for="opt-proxyUserId">${escapeHtml(t("opt.userIDColon"))}</label>
        <input id="opt-proxyUserId" class="form-input" type="text" maxlength="255" data-opt="proxyUserId" value="${escapeHtml(p.proxyUserId)}" />
        <label for="opt-proxyPassword">${escapeHtml(t("opt.passwordColon"))}</label>
        <div class="password-input-wrap">
          <input id="opt-proxyPassword" class="form-input" type="password" maxlength="255" data-opt="proxyPassword" value="${escapeHtml(p.proxyPassword)}" />
          <button type="button" class="btn-toggle-pw" id="btn-toggle-proxy-pw" title="${escapeHtml(t("opt.showHidePassword"))}">👁</button>
        </div>
      </div>
    `)}
    ${card(t("settings.secExceptions"), fieldBlock(t("opt.exceptionMasksColon"), `<textarea id="opt-proxyExceptionMasks" class="form-input os-textarea" rows="4" spellcheck="false" data-opt="proxyExceptionMasks">${escapeHtml(p.proxyExceptionMasks)}</textarea>`))}
  `;
}

function renderIdentdPage(ctx) {
  const p = ctx.p;
  return `
    ${card(t("settings.secIdent"), `
      ${optToggle(p, "identdEnabled", "opt.enableIdentdServer")}
      <div class="os-form-grid">
        <label for="opt-identdUserId">${escapeHtml(t("opt.userIDColon"))}</label>
        <input id="opt-identdUserId" class="form-input" type="text" maxlength="32" data-opt="identdUserId" value="${escapeHtml(p.identdUserId)}" />
        <label for="opt-identdSystem">${escapeHtml(t("opt.systemColon"))}</label>
        <input id="opt-identdSystem" class="form-input" type="text" maxlength="32" data-opt="identdSystem" value="${escapeHtml(p.identdSystem)}" />
        <label for="opt-identdPort">${escapeHtml(t("opt.portColon"))}</label>
        <input id="opt-identdPort" class="form-input os-input-sm" type="text" maxlength="5" data-opt="identdPort" value="${escapeHtml(p.identdPort)}" />
      </div>
      <p id="options-identd-error" class="form-error os-indent-error" role="alert" ${ctx.identdError ? "" : "hidden"}>${escapeHtml(ctx.identdError)}</p>
    `)}
    ${card(t("settings.secIdentBehavior"), [
      optToggle(p, "identdShowRequests", "opt.showIdentdRequests"),
      optToggle(p, "identdOnlyWhenConnecting", "opt.enableOnlyWhenConnecting"),
      optToggle(p, "identdUseEmailId", "opt.useIDFromEmailAddress"),
    ].join(""))}
  `;
}

function renderLocalPage(ctx) {
  const p = ctx.p;
  return `
    ${card(t("settings.secLocalConnect"), [
      optToggle(p, "localOnConnectGetHost", "opt.getHostName"),
      optToggle(p, "localOnConnectGetIp", "opt.getIPAddress"),
    ].join(""))}
    ${card(t("settings.secLookup"), `
      <div class="os-card-body-inner">
        ${radioMarkup("opt-localLookupMethod", "normal", t("opt.normal"), p.localLookupMethod === "normal", "localLookupMethod")}
        ${radioMarkup("opt-localLookupMethod", "server", t("opt.server"), p.localLookupMethod === "server", "localLookupMethod")}
        ${radioMarkup("opt-localLookupMethod", "website", t("opt.websiteColon"), p.localLookupMethod === "website", "localLookupMethod")}
      </div>
      ${fieldBlock(t("opt.websiteColon"), `<input id="opt-localLookupWebsite" class="form-input" type="text" data-opt="localLookupWebsite" value="${escapeHtml(p.localLookupWebsite)}" />`)}
    `)}
    ${card(t("settings.secLocalManual"), `
      <div class="os-form-grid">
        <label for="opt-localHostName">${escapeHtml(t("opt.hostNameColon"))}</label>
        <input id="opt-localHostName" class="form-input" type="text" data-opt="localHostName" value="${escapeHtml(p.localHostName)}" />
        <label for="opt-localIpAddress">${escapeHtml(t("opt.ipAddressColon"))}</label>
        <input id="opt-localIpAddress" class="form-input" type="text" data-opt="localIpAddress" value="${escapeHtml(p.localIpAddress)}" />
      </div>
    `)}
  `;
}

function renderAdvancedPage(ctx) {
  const p = ctx.p;
  return `
    ${card(t("settings.secScripts"), `
      ${optToggle(p, "pythonEnabled", "opt.enablePythonScriptsPy")}
      ${fieldBlock(t("opt.pythonPathEmptyAutoDetectColon"), `<input id="opt-pythonPath" class="form-input" type="text" placeholder="${escapeHtml(t("opt.autoPATHOrPythonPythonExe"))}" data-opt="pythonPath" value="${escapeHtml(p.pythonPath || "")}" />`)}
    `)}
    ${card(t("settings.secDiagnostics"), optToggle(p, "connectDebug", "opt.writeConnectDebugLogLogsConnectDebugLog", { checked: p.connectDebug !== false }))}
  `;
}

function renderOptionsPage(ctx) {
  const page = isPage(ctx.state.optionsPage) ? ctx.state.optionsPage : "display";
  switch (page) {
    case "display": return renderDisplayPage(ctx);
    case "themes": return renderThemesPage(ctx);
    case "display-colors": return renderColorsPage(ctx);
    case "display-rss": return renderRssPage(ctx);
    case "display-options": return renderLanguagePage(ctx);
    case "irc": return renderChatPage(ctx);
    case "irc-options": return renderBehaviorPage(ctx);
    case "irc-messages": return renderMessagesPage(ctx);
    case "irc-catcher": return renderLinksPage(ctx);
    case "irc-logging": return renderLoggingPage(ctx);
    case "irc-flood": return renderFloodPage(ctx);
    case "mouse": return renderMousePage(ctx);
    case "mouse-drop": return renderDropPage(ctx);
    case "connect-options": return renderConnectionPage(ctx);
    case "connect-proxy": return renderProxyPage(ctx);
    case "connect-identd": return renderIdentdPage(ctx);
    case "connect-local": return renderLocalPage(ctx);
    case "advanced": return renderAdvancedPage(ctx);
    default: return `<div class="os-empty">${escapeHtml(t("opt.notAvailableInFerricYet"))}</div>`;
  }
}

function htmlToSearchText(html) {
  return String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function searchOptionsPages(ctx, query) {
  const terms = String(query || "").toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const hits = [];
  for (const group of OPTIONS_GROUPS) {
    const groupTitle = t(`settings.group.${group.id}`);
    for (const id of group.pages) {
      const title = t(`settings.page.${id}.title`);
      const desc = t(`settings.page.${id}.desc`);
      const pageHtml = renderOptionsPage({ ...ctx, state: { ...ctx.state, optionsPage: id } });
      const hay = `${groupTitle} ${title} ${desc} ${htmlToSearchText(pageHtml)}`.toLowerCase();
      if (!terms.every((term) => hay.includes(term))) continue;
      const cards = [];
      for (const section of pageHtml.split('<section class="os-card').slice(1)) {
        const text = htmlToSearchText(section);
        if (!terms.every((term) => text.includes(term))) continue;
        const m = section.match(/class="os-card-title">([^<]+)</);
        if (m) cards.push(m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"'));
      }
      hits.push({ id, group: groupTitle, title, cards });
    }
  }
  return hits;
}

export function renderOptionsNavHtml(current, ctx, query = "") {
  const trimmed = String(query || "").trim();
  if (!trimmed) return renderOptionsNav(current);
  const hits = searchOptionsPages(ctx, trimmed);
  if (hits.length === 0) {
    return `<div class="os-search-empty">${escapeHtml(t("settings.searchEmpty"))}</div>`;
  }
  return `<div class="os-nav-group">${hits.map((hit) => {
    const selected = hit.id === current;
    const sub = hit.cards.slice(0, 2).join(" · ") || hit.group;
    return `<button type="button" class="os-nav-item${selected ? " is-selected" : ""}" data-page="${hit.id}"${selected ? ' aria-current="page"' : ""}>
      <span class="os-nav-icon">${pageIcon(hit.id)}</span>
      <span class="os-nav-text">
        <span class="os-nav-label">${escapeHtml(hit.title)}</span>
        <span class="os-nav-sub">${escapeHtml(sub)}</span>
      </span>
    </button>`;
  }).join("")}</div>`;
}

function renderOptionsNav(current) {
  return OPTIONS_GROUPS.map((group) => {
    const items = group.pages.map((id) => {
      const selected = id === current;
      return `<button type="button" class="os-nav-item${selected ? " is-selected" : ""}" data-page="${id}"${selected ? ' aria-current="page"' : ""}>
        <span class="os-nav-icon">${pageIcon(id)}</span>
        <span class="os-nav-label">${escapeHtml(t(`settings.page.${id}.title`))}</span>
      </button>`;
    }).join("");
    return `<div class="os-nav-group"><div class="os-nav-heading">${escapeHtml(t(`settings.group.${group.id}`))}</div>${items}</div>`;
  }).join("");
}

function renderSubmodal(ctx) {
  const p = ctx.p;
  const sub = ctx.subdialog;
  if (!sub) return "";
  const shell = (title, body, cls = "") => `
    <div class="os-submodal-overlay" id="options-submodal-backdrop">
      <div class="os-submodal ${cls}" role="dialog" aria-modal="true" aria-labelledby="submodal-title">
        <div class="os-submodal-head" id="submodal-title">${escapeHtml(title)}</div>
        <div class="os-submodal-body">${body}</div>
        <div class="os-submodal-actions">
          <button type="button" class="btn btn-secondary" id="submodal-cancel">${escapeHtml(t("common.cancel"))}</button>
          <button type="button" class="btn btn-primary" id="submodal-ok">${escapeHtml(t("common.ok"))}</button>
        </div>
      </div>
    </div>`;
  if (sub === "Perform") {
    return shell(t("opt.performOnConnect"), `
      ${toggleMarkup(t("opt.enablePerformOnConnect"), "", 'id="sub-performEnabled"', p.performEnabled !== false)}
      ${fieldBlock(t("opt.commandsToExecuteWhenConnectedColon"), `<textarea id="sub-performCommands" class="form-input os-textarea os-mono" rows="6">${escapeHtml(p.performCommands || "")}</textarea>`)}
    `);
  }
  if (sub === "Retry") {
    return shell(t("opt.connectionRetry"), `
      <div class="os-form-grid">
        <label for="sub-retryCount">${escapeHtml(t("opt.retryCountColon"))}</label>
        <input id="sub-retryCount" class="form-input os-input-sm" type="text" value="${escapeHtml(p.retryCount || "10")}" />
        <label for="sub-retryDelay">${escapeHtml(t("opt.delaySecondsColon"))}</label>
        <input id="sub-retryDelay" class="form-input os-input-sm" type="text" value="${escapeHtml(p.retryDelay || "30")}" />
      </div>
    `);
  }
  if (sub === "SSL") {
    return shell(t("opt.sslConfiguration"), `
      ${toggleMarkup(t("opt.rejectInvalidCertificates"), "", 'id="sub-sslRejectInvalid"', !!p.sslRejectInvalid)}
      ${toggleMarkup(t("opt.allowSelfSignedCertificates"), "", 'id="sub-sslAllowSelfSigned"', p.sslAllowSelfSigned !== false)}
      <p class="os-field-note os-indent">${escapeHtml(t("opt.onTheCertificateIsStillCheckedValidityPeriodHost"))}</p>
    `, "os-submodal-wide");
  }
  if (sub === "Ports") {
    return shell(t("opt.portConfiguration"), `
      ${fieldBlock(t("opt.defaultPortColon"), `<input id="sub-defaultPort" class="form-input os-input-sm" type="text" value="${escapeHtml(p.defaultPort || "6667")}" />`)}
      <p class="os-field-note os-indent">${escapeHtml(t("opt.standardPorts6667PlainText6697SSL"))}</p>
    `);
  }
  if (sub === "LoggingOptions") {
    return shell(t("opt.automaticLogReloadOptions"), `
      <div class="os-subgroup-title">${escapeHtml(t("opt.logColon"))}</div>
      ${toggleMarkup(t("opt.channel"), "", 'id="sub-logChannel"', p.logChannel !== false)}
      ${toggleMarkup(t("opt.chatPrivateMessages"), "", 'id="sub-logQuery"', p.logQuery !== false)}
      ${toggleMarkup(t("opt.status"), "", 'id="sub-logStatus"', p.logStatus !== false)}
      <div class="os-subgroup-title">${escapeHtml(t("opt.reloadColon"))}</div>
      ${toggleMarkup(t("opt.channel"), "", 'id="sub-reloadLogChannel"', !!p.reloadLogChannel)}
      ${toggleMarkup(t("opt.chatPrivateMessages"), "", 'id="sub-reloadLogQuery"', p.reloadLogQuery !== false)}
      ${fieldBlock(t("opt.linesToReloadColon"), `<input id="sub-reloadLines" class="form-input os-input-sm" type="text" value="${escapeHtml(p.reloadLines || "100")}" />`)}
    `);
  }
  return "";
}

export function renderOptionsShell(ctx) {
  const page = isPage(ctx.state.optionsPage) ? ctx.state.optionsPage : "display";
  const group = groupForPage(page);
  const title = t(`settings.page.${page}.title`);
  const desc = t(`settings.page.${page}.desc`);
  return `
    <div class="modal-overlay" id="options-modal-backdrop">
      <div class="modal-card options-dialog os-dialog" role="dialog" aria-modal="true" aria-labelledby="options-title">
        <div class="os-header">
          <div class="os-heading">
            <div class="os-title" id="options-title">${escapeHtml(t("opt.options"))}</div>
            <div class="os-subtitle">${escapeHtml(t("settings.subtitle"))}</div>
          </div>
          <button type="button" class="os-close" data-options-close aria-label="${escapeHtml(t("settings.close"))}" title="${escapeHtml(t("settings.close"))}">✕</button>
        </div>
        <div class="os-body">
          <aside class="os-sidebar">
            <div class="os-search-wrap">
              <input id="options-search" type="search" class="form-input os-search-input" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(t("settings.searchPlaceholder"))}" aria-label="${escapeHtml(t("settings.searchPlaceholder"))}" value="${escapeHtml(ctx.searchQuery || "")}" />
            </div>
            <nav class="os-nav" aria-label="${escapeHtml(t("opt.optionCategories"))}">${renderOptionsNavHtml(page, ctx, ctx.searchQuery || "")}</nav>
          </aside>
          <div class="os-detail">
            <div class="os-page-head">
              <div class="os-page-icon">${pageIcon(page)}</div>
              <div class="os-page-heading">
                <div class="os-page-eyebrow">${escapeHtml(t(`settings.group.${group.id}`))}</div>
                <h3 class="os-page-title">${escapeHtml(title)}</h3>
                <p class="os-page-desc">${escapeHtml(desc)}</p>
              </div>
            </div>
            <div class="os-page-scroll" data-shown="${page}">${renderOptionsPage(ctx)}</div>
          </div>
        </div>
        <div class="os-footer">
          <button id="options-help" class="btn btn-secondary" type="button">${escapeHtml(t("opt.help"))}</button>
          <div class="os-footer-spacer"></div>
          <button id="options-cancel" class="btn btn-secondary" type="button">${escapeHtml(t("common.cancel"))}</button>
          <button id="options-ok" class="btn btn-primary" type="button">${escapeHtml(t("common.ok"))}</button>
        </div>
        ${renderSubmodal(ctx)}
      </div>
    </div>`;
}
