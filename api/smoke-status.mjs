const repository = 'zinaelnahel/eu-ai-act-research-desk';
const api = 'https://api.github.com/repos/' + repository;
// GitHub's branch and status filters can lag behind new runs, so the newest runs are filtered here instead.
const runsUrl = api + '/actions/workflows/starter-smoke.yml/runs?per_page=20';
const runTitle = 'Ask AI starters and semantic boundaries';
const summaryTitle = 'Hosted smoke summary';
const githubHeaders = {Accept: 'application/vnd.github+json'};

export function parseSmokeSummary(message) {
  const values = {};
  for (const key of ['passed', 'total', 'fallbacks', 'failures']) {
    const match = new RegExp('(?:^|\\s)' + key + '=(\\d+)(?:\\s|$)').exec(message ?? '');
    if (!match) return null;
    values[key] = Number(match[1]);
  }
  const {passed, total, fallbacks, failures} = values;
  return total > 0 && passed + fallbacks + failures === total ? values : null;
}

// The weekly job writes its pass and fallback counts as a public annotation on the "hosted" job.
// Without that annotation (older runs, or GitHub unavailable) the status falls back to the run conclusion.
async function fetchSummary(fetchRuns, runId) {
  try {
    const jobsResponse = await fetchRuns(api + '/actions/runs/' + runId + '/jobs', {
      headers: githubHeaders, signal: AbortSignal.timeout(5000),
    });
    if (!jobsResponse.ok) return null;
    const job = (await jobsResponse.json()).jobs?.find(item => item.name === 'hosted');
    if (!Number.isSafeInteger(job?.id)) return null;
    const notesResponse = await fetchRuns(api + '/check-runs/' + job.id + '/annotations', {
      headers: githubHeaders, signal: AbortSignal.timeout(5000),
    });
    if (!notesResponse.ok) return null;
    const notes = await notesResponse.json();
    const note = Array.isArray(notes) ? notes.find(item => item.title === summaryTitle) : null;
    return parseSmokeSummary(note?.message);
  } catch {
    return null;
  }
}

export function createSmokeStatusHandler(fetchRuns = fetch) {
  return async request => {
    if (request.method !== 'GET') return new Response(null, {status: 405, headers: {Allow: 'GET'}});
    try {
      const response = await fetchRuns(runsUrl, {headers: githubHeaders, signal: AbortSignal.timeout(5000)});
      if (!response.ok) throw new Error('GitHub Actions unavailable');
      const {workflow_runs: runs} = await response.json();
      const run = runs.find(item => item.display_title === runTitle &&
        item.head_branch === 'main' && item.status === 'completed');
      const date = run?.run_started_at ?? run?.created_at;
      if (run && (!Number.isSafeInteger(run.id) || !Number.isFinite(Date.parse(date)) || !run.conclusion)) {
        throw new Error('Invalid workflow run');
      }
      const summary = run ? await fetchSummary(fetchRuns, run.id) : null;
      return Response.json({latest: run ? {
        date, conclusion: run.conclusion, url: 'https://github.com/' + repository + '/actions/runs/' + run.id,
        ...(summary ?? {}),
      } : null}, {headers: {'Cache-Control': 'public, max-age=0, s-maxage=900'}});
    } catch {
      return Response.json({error: 'Hosted smoke status unavailable'}, {status: 503, headers: {'Cache-Control': 'no-store'}});
    }
  };
}

export default {fetch: createSmokeStatusHandler()};
