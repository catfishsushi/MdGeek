export function parseProposal(source: string, answer: string) {
  const body = answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  if (!body.startsWith('{') || !body.includes('"edits"')) return;
  const invalid = new Error('Could not match the proposed edits safely. Ask for smaller changes.');
  let data;
  try { data = JSON.parse(body); } catch { throw invalid; }
  if (!Array.isArray(data.edits) || !data.edits.length || data.edits.length > 500) throw invalid;
  const changes = data.edits.map((edit: unknown) => {
    if (!edit || typeof edit !== 'object' || !('find' in edit) || !('replace' in edit)
        || typeof edit.find !== 'string' || typeof edit.replace !== 'string') throw invalid;
    const { find, replace } = edit;
    const start = source.indexOf(find);
    if (start < 0 || (find === '' && (source || data.edits.length !== 1))
        || source.lastIndexOf(find) !== start) throw invalid;
    return { start, find, replace };
  }) as { start: number; find: string; replace: string }[];
  let next = '';
  let cursor = 0;
  for (const { start, find, replace } of changes.sort((a, b) => a.start - b.start)) {
    if (start < cursor) throw invalid;
    next += source.slice(cursor, start) + replace;
    cursor = start + find.length;
  }
  next += source.slice(cursor);
  if (next === source) throw new Error('The proposed edits leave the page unchanged.');
  return { source, next, summary: typeof data.summary === 'string' ? data.summary : 'Proposed changes' };
}
