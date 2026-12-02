/** Apply literal model-supplied bytes only to a unique source span.
 * No replacement-template expansion and no overlapping ambiguous matches.
 * The caller retains path authorization, current blob SHA and commit readback.
 */
export function applyExactRepairEdit(source, original, replacement) {
  if (typeof source !== 'string' || typeof original !== 'string' ||
      !original.length || typeof replacement !== 'string')
    return {ok:false, reason:'INVALID_EXACT_EDIT'};
  // Unicode-mode matching detects unpaired surrogates without rejecting valid
  // supplementary characters. UTF-8 encoding would silently replace them.
  // Raw NUL is a binary-data marker, not editable repository source text.
  // Keep textual escape sequences such as \u0000 valid.
  const unpairedSurrogate = /[\uD800-\uDFFF]/u;
  if ([source, original, replacement].some(value => value.includes('\u0000') || unpairedSurrogate.test(value)))
    return {ok:false, reason:'INVALID_EXACT_EDIT'};
  const start = source.indexOf(original);
  if (start < 0) return {ok:false, reason:'SOURCE_BLOCK_NOT_FOUND'};
  if (source.indexOf(original, start + 1) >= 0)
    return {ok:false, reason:'SOURCE_BLOCK_AMBIGUOUS'};
  return {ok:true, content:source.slice(0,start) + replacement + source.slice(start+original.length)};
}
