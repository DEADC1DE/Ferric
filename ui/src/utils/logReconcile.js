/**
 * Reconciles the currently rendered DOM slice (`prevLog`) with a newly loaded
 * scrollback array (`messages`) so async history hydration preserves visible
 * DOM rows instead of wiping and rebuilding them.
 */
export function reconcileHistoryLog(prevLog, bufKey, messages, getSig) {
  if (
    !prevLog ||
    typeof prevLog !== "object" ||
    prevLog.key !== bufKey ||
    !Array.isArray(messages) ||
    messages.length === 0 ||
    !prevLog.last
  ) {
    return { action: "rebuild" };
  }

  let lastIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (getSig(messages[i]) === prevLog.last) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx < 0) {
    return { action: "rebuild" };
  }

  let drawnFromIdx = -1;
  if (prevLog.drawnFirst) {
    for (let i = lastIdx; i >= 0; i--) {
      if (getSig(messages[i]) === prevLog.drawnFirst) {
        drawnFromIdx = i;
        break;
      }
    }
  } else if (prevLog.drawnFrom === 0 && prevLog.first) {
    for (let i = lastIdx; i >= 0; i--) {
      if (getSig(messages[i]) === prevLog.first) {
        drawnFromIdx = i;
        break;
      }
    }
  }

  if (drawnFromIdx < 0) {
    return { action: "rebuild" };
  }

  const firstSig = getSig(messages[0]);
  const drawnFirstSig = getSig(messages[drawnFromIdx]);
  const needFill = drawnFromIdx > 0;

  if (lastIdx === messages.length - 1) {
    return {
      action: "keep",
      needFill,
      nextLog: {
        key: bufKey,
        count: messages.length,
        first: firstSig,
        last: prevLog.last,
        drawnFrom: drawnFromIdx,
        drawnFirst: drawnFirstSig,
      },
    };
  }

  return {
    action: "append",
    needFill,
    nextLog: {
      key: bufKey,
      count: lastIdx + 1,
      first: firstSig,
      last: prevLog.last,
      drawnFrom: drawnFromIdx,
      drawnFirst: drawnFirstSig,
    },
  };
}
