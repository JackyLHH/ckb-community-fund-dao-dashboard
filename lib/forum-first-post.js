// Discourse leaves a topic visible after its author deletes the original post.
/** @param {{ post_number: number, user_deleted?: boolean, cooked?: string } | undefined} post */
export function isAuthorDeletedFirstPost(post) {
  if (post?.post_number !== 1) return false;
  const body = post.cooked?.trim() ?? '';
  return post.user_deleted === true || body === '(topic deleted by author)' || body === '<p>(topic deleted by author)</p>';
}

// The category listing has no first-post deletion flag. Keep this verified
// source available to the live listing, cached detail and digest catch-up.
/** @param {number | string} id */
export function reviewedDeletedTopicSource(id) {
  return String(id) === '11589' ? 'https://talk.nervos.org/t/11589/1' : null;
}
