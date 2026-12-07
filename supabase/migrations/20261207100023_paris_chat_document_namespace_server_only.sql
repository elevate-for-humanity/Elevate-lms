-- These drafts use server-verified account, workspace and conversation ownership.
-- Other prefixes keep the storage policies defined by their respective owners.
CREATE POLICY paris_chat_documents_server_only
ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated
USING (bucket_id <> 'documents' OR split_part(name, '/', 1) <> 'paris-chat-documents')
WITH CHECK (bucket_id <> 'documents' OR split_part(name, '/', 1) <> 'paris-chat-documents');
