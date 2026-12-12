const base = 'http://127.0.0.1:4173';
const get = async (p) => {
  const res = await fetch(base + p);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, size: text.length, json };
};

const list = await get('/api/titles?limit=2');
const home = await get('/api/home');
const detail = await get('/api/titles/cowboy-bebop');
const sched = await get('/api/schedule?offset=0');
const streams = await get('/api/titles/cowboy-bebop/streams?episode=1');

const out = {
  titles: { keys: Object.keys(list.json || {}), total: list.json?.total, itemKeys: Object.keys(list.json?.items?.[0] || {}), facets: list.json?.facets },
  home: { keys: Object.keys(home.json || {}), sections: home.json?.sections && Object.keys(home.json.sections) },
  detail: { keys: Object.keys(detail.json || {}), titleKeys: Object.keys(detail.json?.title || {}), episodeKeys: Object.keys(detail.json?.episodes?.[0] || {}), episode0: detail.json?.episodes?.[0], comments: detail.json?.comments?.length, similar: detail.json?.similar?.length, size: detail.size },
  schedule: { keys: Object.keys(sched.json || {}), day0: sched.json?.days?.[0], size: sched.size },
  streams: { status: streams.status, keys: Object.keys(streams.json || {}), sample: JSON.stringify(streams.json).slice(0, 500) },
};
console.log(JSON.stringify(out, null, 1));
