export function encodePath(path: string[]): string {
  return path.map(encodeURIComponent).join(".");
}

export function decodePath(encodedPath: string): string[] {
  return encodedPath.split(".").map(decodeURIComponent);
}

/** Build the endpoint URL by appending the encoded endpoint path to `baseUrl`. */
export function buildEndpointUrl(baseUrl: string, path: string[]): URL {
  const url = new URL(baseUrl);
  const encodedPath = encodePath(path);
  url.pathname = url.pathname.replace(/\/$/, "") + "/" + encodedPath;
  return url;
}
