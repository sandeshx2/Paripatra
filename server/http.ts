export interface HandlerRequest {
  url: string;
  headers: { host?: string };
}

export interface HandlerResponse {
  setHeader(name: string, value: string): void;
  status(code: number): HandlerResponse;
  send(body: string): void;
  json(body: unknown): void;
}
