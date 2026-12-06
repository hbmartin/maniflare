-- Settings used to store a random "API key" in the private user's data, in
-- plain text, which nothing accepted. Keys are better-auth's now, hashed in
-- auth_api_key; the old values go.
UPDATE private_users
SET data = json_remove(data, '$.apiKey')
WHERE json_type(data, '$.apiKey') IS NOT NULL;
