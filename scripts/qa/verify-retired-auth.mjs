// A failed Auth request must leave the profile intact. A transport error,
// empty payload or a different tombstone is not a deletion receipt.
export async function verifyRetiredAuth(admin, id) {
  const {data,error}=await admin.getUserById(id);
  if (error?.status===404 && error.code==='user_not_found' && !data?.user) return;
  if (!error && data?.user?.id===id && data.user.deleted_at) return;
  throw new Error('QA cleanup incomplete: Auth retirement not verified');
}
