/** The JSON body of an API response; callers narrow the fields they use. */
export async function readJson<Body = Record<string, unknown>>(response: Response) {
  return (await response.json()) as Body;
}
