export const gatewayOrigin = 'https://ai-chat-gateway.gl-inet.net';
export const localGatewayOrigin = 'http://127.0.0.1:8080';

export function gatewayTransport(origin, send = fetch) {
  if (origin === gatewayOrigin) return send;
  if (origin !== localGatewayOrigin) throw Error('Invalid Gateway origin');
  return (url, options) => {
    const request = new URL(url);
    if (request.origin !== gatewayOrigin) throw Error('Invalid Gateway request origin');
    return send(origin + request.pathname + request.search, {...options, redirect: 'error'});
  };
}
