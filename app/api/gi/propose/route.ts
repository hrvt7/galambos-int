// Upload step 1: read the files and propose a column mapping for each source. Nothing is imported or stored.
// The dictionary places known headers; the AI (when a key is set) proposes the rest. The user confirms every proposal.
import Anthropic from '@anthropic-ai/sdk';
import { isAuthed } from '../../../../lib/auth';
import { proposeMappings } from '../../../../lib/gi/service';
import { aiSuggester, aiValueSuggester } from '../../../../lib/gi/import/ai-suggest';
import { readUploads } from '../upload';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!(await isAuthed())) return new Response('Unauthorized', { status: 401 });
  const form = await req.formData();
  const read = await readUploads(form);
  if ('error' in read) return Response.json({ error: read.error }, { status: read.status });
  let entityOverride: Record<string, string> = {};
  try { entityOverride = JSON.parse(String(form.get('entities') ?? '{}')); } catch { /* ignore a malformed override */ }
  const ai = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
  try {
    const sources = await proposeMappings(read.files, ai ? aiSuggester(ai) : undefined, ai ? aiValueSuggester(ai) : undefined, entityOverride);
    return Response.json({ sources, ai: !!ai });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 422 });
  }
}
