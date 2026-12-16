---
'auditeur': patch
---

S3 destinations and the S3 anchor encode each tenant and stream ID as one key segment, so an ID with `/` can no longer reach another folder, and the IDs `.` and `..` are refused. Destination URLs are trimmed, and a Splunk URL or S3 endpoint with a query or fragment is a config error. The URL check on saving a stream now covers an S3 stream with no endpoint.
