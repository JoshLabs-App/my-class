export function onRequestGet() {
  return new Response(JSON.stringify({ error: 'legacy_v1_frozen' }), {
    status: 404,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

export function onRequestHead() {
  return new Response(null, {
    status: 404,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
