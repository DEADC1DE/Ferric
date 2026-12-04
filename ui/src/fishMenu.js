// FiSH 10 menu. Labels come from `t`. The switches are the
// caller's options object; this module only describes the menu.

export const FISH_MARK = "\x02\x0312·\x03\x02";

export const FISH_MENU_DEFAULTS = {
  plainPrefix: "+p ",
  autoKeyx: true,
  ipAfterConnect: false,
  encryptOutgoing: true,
  decryptIncoming: true,
  markIn: 0,
  markOut: false,
  markStyle: 2,
  nickTrack: false,
  encryptNotice: false,
  encryptAction: false,
  encryptTopic: false,
  dh1080Cbc: true,
};

function stateOf(t, on) {
  return on ? t("fish.stateOn") : t("fish.stateOff");
}

function withState(t, label, on) {
  return `${label} [${stateOf(t, on)}]`;
}

function enableDisable(t, onAction, offAction) {
  return [
    { label: t("fish.enable"), action: onAction.action, key: onAction.key, value: onAction.value },
    { label: t("fish.disable"), action: offAction.action, key: offAction.key, value: offAction.value },
  ];
}

function flag(t, label, on, key) {
  return {
    label: withState(t, label, on),
    children: enableDisable(
      t,
      { action: "fish-flag", key, value: true },
      { action: "fish-flag", key, value: false },
    ),
  };
}

/**
 * Entries for one FiSH menu. `target.kind` is channel, query, nick or menu.
 * Key commands need `target.name`. A nick can copy the channel key.
 */
export function fishMenuItems(t, opts, target) {
  const o = { ...FISH_MENU_DEFAULTS, ...opts };
  const name = target?.name || "";
  const items = [];
  if (name) {
    if (target.kind === "query" || target.kind === "nick") {
      items.push(
        { label: t("pop.dh1080KeyXchange"), action: "dh1080" },
        { separator: true },
      );
    }
    items.push(
      { label: t("fish.showKey"), action: "fish-show" },
      { label: t("fish.setKey"), action: "fish-set" },
      { label: t("fish.setKeyUtf8"), action: "fish-set" },
      { label: t("fish.removeKey"), action: "fish-remove" },
    );
    if (target.kind === "nick" && target.channel) {
      items.push({ label: t("fish.sameKey", { channel: target.channel }), action: "fish-same" });
    }
    items.push({ separator: true });
  }
  items.push(
    { label: t("fish.plainPrefix", { prefix: o.plainPrefix }), action: "fish-prefix" },
    flag(t, t("fish.autoKeyx"), o.autoKeyx, "queryAutoKeyx"),
    {
      label: t("fish.localIp"),
      children: [
        { label: t("fish.ipNow"), action: "fish-ip-now" },
        {
          label: withState(t, t("fish.ipAfter"), o.ipAfterConnect),
          children: enableDisable(
            t,
            { action: "fish-flag", key: "fishSetIpOnConnect", value: true },
            { action: "fish-flag", key: "fishSetIpOnConnect", value: false },
          ),
        },
        { label: t("fish.ipCopy"), action: "fish-ip-copy" },
        { label: t("fish.ipShow"), action: "fish-ip-show" },
      ],
    },
    {
      label: t("fish.misc"),
      children: [
        flag(t, t("fish.out"), o.encryptOutgoing, "fishEncryptOutgoing"),
        flag(t, t("fish.in"), o.decryptIncoming, "fishDecryptIncoming"),
        {
          label: t("fish.markIn"),
          children: [
            { label: t("fish.markPrefix"), action: "fish-flag", key: "fishMarkIn", value: 2 },
            { label: t("fish.markSuffix"), action: "fish-flag", key: "fishMarkIn", value: 1 },
            { label: t("fish.disable"), action: "fish-flag", key: "fishMarkIn", value: 0 },
          ],
        },
        {
          label: withState(t, t("fish.markOut"), o.markOut),
          children: [
            { label: t("fish.enable"), action: "fish-flag", key: "fishMarkOut", value: true },
            { label: t("fish.disable"), action: "fish-flag", key: "fishMarkOut", value: false },
            { separator: true },
            { label: t("fish.style", { n: 1 }), action: "fish-style", value: 1 },
            { label: t("fish.style", { n: 2 }), action: "fish-style", value: 2 },
            { label: t("fish.style", { n: 3 }), action: "fish-style", value: 3 },
          ],
        },
        flag(t, t("fish.nickTrack"), o.nickTrack, "fishNickTrack"),
        flag(t, t("fish.notice"), o.encryptNotice, "fishEncryptNotice"),
        flag(t, t("fish.action"), o.encryptAction, "fishEncryptAction"),
        { label: t("fish.openIni"), action: "fish-open" },
        { label: t("fish.about"), action: "fish-about" },
        flag(t, t("fish.topic"), o.encryptTopic, "fishEncryptTopic"),
        ...(target?.kind === "query" ? [{
          label: withState(t, t("fish.cbcKeyx"), o.dh1080Cbc !== false),
          children: enableDisable(
            t,
            { action: "fish-cbc-flag", value: true },
            { action: "fish-cbc-flag", value: false },
          ),
        }] : []),
      ],
    },
  );
  return items;
}

/** Mark for our own encrypted line. Style 3 colors the nick in the row, not the text. */
export function outgoingMark(text, opts, own) {
  if (!own || !opts?.markOut) return text;
  const style = Number(opts.markStyle) || 2;
  if (style === 1) return `${text} ${FISH_MARK}`;
  if (style === 3) return text;
  return `${FISH_MARK} ${text}`;
}
