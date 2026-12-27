const CREATE = `mutation($input: CreatePostInput!) { createPost(input: $input) {
  __typename
  ... on PostActionSuccess { post { id status } }
  ... on NotFoundError { message } ... on UnauthorizedError { message } ... on UnexpectedError { message }
  ... on RestProxyError { message } ... on LimitReachedError { message } ... on InvalidInputError { message }
} }`;

export class BufferError extends Error {
  // `ambiguous`: the post may exist in Buffer even though the call failed.
  constructor(message, ambiguous = false) { super(message); this.ambiguous = ambiguous; }
}

export function createBuffer({ key, fetchFn = fetch }) {
  async function gql(query, variables) {
    let res, body;
    try {
      res = await fetchFn('https://api.buffer.com', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(60_000),
      });
      body = await res.json();
    } catch (e) { throw new BufferError(`Lost contact with Buffer: ${e.message}`, true); }
    if (!res.ok || body.errors) throw new BufferError(`Buffer said: ${body.errors?.[0]?.message || res.status}`, res.status >= 500);
    return body.data;
  }
  return {
    enabled: Boolean(key),
    async tiktokChannels() {
      const { account } = await gql('{ account { organizations { id } } }');
      const out = [];
      for (const o of account.organizations) {
        const d = await gql('query($i: ChannelsInput!) { channels(input: $i) { id name service isDisconnected } }', { i: { organizationId: o.id } });
        out.push(...d.channels.filter((c) => c.service === 'tiktok').map(({ id, name, isDisconnected }) => ({ id, name, connected: !isDisconnected })));
      }
      return out;
    },
    async createPost({ channelId, text, videoUrl, mode, promotes }) {
      const { createPost: r } = await gql(CREATE, { input: {
        channelId, text,
        // Buffer accepts `url` until April 14, 2027; after that, videos must be uploaded as assets.
        assets: [{ video: { url: videoUrl } }],
        mode: 'addToQueue', schedulingType: 'automatic', needsApproval: false,
        saveToDraft: mode !== 'queue',
        aiAssisted: true,
        metadata: { tiktok: { isAiGenerated: true, isBrandOrganic: promotes === 'own', isBrandedContent: promotes === 'other' } },
      } });
      if (r.__typename !== 'PostActionSuccess') throw new BufferError(`Buffer refused the post: ${r.message || r.__typename}`);
      return r.post;
    },
  };
}
