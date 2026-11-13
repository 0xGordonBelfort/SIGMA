// Client helper for the post reaction route (POST / DELETE
// /api/posts/[id]/like). Every comment is a Post row, so a comment's heart
// uses exactly this route — the server owns the block, protected-account
// and rate-limit rules, and answers the authoritative count.
//
// Resolves to the server's count after the write, or throws with the HTTP
// status so the caller can roll its optimistic state back.

export interface PostLikeResult {
  liked: boolean;
  count: number;
}

export async function setPostLike(
  postId: string,
  liked: boolean
): Promise<PostLikeResult> {
  const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/like`, {
    method: liked ? "POST" : "DELETE",
    headers: { "content-type": "application/json" },
    body: liked ? JSON.stringify({ emoji: "❤️" }) : undefined,
  });
  if (!res.ok) {
    throw Object.assign(new Error(`like ${res.status}`), { status: res.status });
  }
  const data = (await res.json().catch(() => null)) as {
    liked?: unknown;
    count?: unknown;
  } | null;
  return {
    liked: typeof data?.liked === "boolean" ? data.liked : liked,
    count: typeof data?.count === "number" ? data.count : -1,
  };
}
