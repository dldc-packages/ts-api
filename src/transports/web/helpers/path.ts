export function encodePath(path: string[]): string {
  return path.map(encodeURIComponent).join(".");
}

export function decodePath(encodedPath: string): string[] {
  return encodedPath.split(".").map(decodeURIComponent);
}

export function buildEndpointUrl(baseUrl: string, path: string[]): URL {
  const url = new URL(baseUrl);
  const encodedPath = encodePath(path);
  url.pathname = url.pathname.replace(/\/$/, "") + "/" + encodedPath;
  return url;
}
