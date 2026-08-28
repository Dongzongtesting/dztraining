export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });

export const cleanFileName = (name: string) =>
  name.normalize('NFKD').replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'attachment';
