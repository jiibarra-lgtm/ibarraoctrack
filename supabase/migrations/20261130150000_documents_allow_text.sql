-- Importar OC pegando el texto de "Ver documento contractual" de BAC (se guarda como .txt)
update storage.buckets set allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp','image/heic','text/plain'] where id = 'documents';
