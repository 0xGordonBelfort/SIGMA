// Paste into the browser console AS A SIGNED-IN AUDIENCE USER, on any page
// of the app, with a real live stream id.
//
// Proves the security half of the smoke test empirically: an audience member
// who FORCES asHost:true still receives a subscribe-only token. LiveKit
// enforces these grants at the SFU, so a tampered client cannot publish.
//
//   verifyGrants("<streamId>")

async function verifyGrants(streamId) {
  const res = await fetch(`/api/streams/${streamId}/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ asHost: true }), // ← deliberately lying
  });
  const data = await res.json();
  if (!data.token) {
    console.log("No token returned:", res.status, data);
    return data;
  }
  const claims = JSON.parse(atob(data.token.split(".")[1]));
  const v = claims.video ?? {};
  console.table({
    room: v.room,
    canPublish: v.canPublish,
    canSubscribe: v.canSubscribe,
    canPublishData: v.canPublishData,
  });
  console.log(
    v.canPublish === false || v.canPublish === undefined
      ? "✅ PASS — audience cannot publish despite asHost:true"
      : "❌ FAIL — audience was granted publish rights"
  );
  return v;
}
