// A hand-picked model belongs to this unsent draft. The server chooses the model for automatic requests.
export function restoreDraftModel(draft) {
  if (typeof draft.modelOverride !== 'string') {
    const hasWork = Boolean(draft.content?.trim() || draft.images?.length || draft.attachments?.length);
    draft.modelOverride = hasWork && typeof draft.model === 'string' ? draft.model : '';
  }
  // An older retry carries its original model (or its intentional absence) inside pending.
  delete draft.model;
  return draft;
}

export function modelRequestFields(override) {
  return typeof override === 'string' && override ? { model: override } : {};
}

// A pending request owns its original model. Only discard choices for unsent drafts.
export function refreshDraftModel(draft, version) {
  if (draft.pending || !draft.modelOverride || version == null || (draft.modelGatewayVersion ?? 0) === version) return false;
  draft.modelOverride = '';
  delete draft.modelGatewayVersion;
  return true;
}

export function modelDisplay(draft, effectiveModel, followLast = true) {
  if (draft.pending) return { kind: 'pending', prefix: '原请求模型', name: draft.pending.model || '由服务端确定' };
  if (draft.modelOverride) return { kind: 'manual', prefix: '本次模型', name: draft.modelOverride };
  if (!followLast) return { kind: 'fixed', prefix: '固定默认模型', name: effectiveModel || '待确认' };
  return { kind: 'follow', prefix: '跟随上次使用', name: effectiveModel || '待确认' };
}
