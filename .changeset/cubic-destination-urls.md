---
'auditeur': patch
---

S3 destinations encode each tenant and stream ID as one key segment, and the S3 anchor each tenant ID, so an ID with `/` can no longer reach another folder, and the IDs `.` and `..` are refused. Destination URLs are trimmed, and a Splunk URL or an S3 destination's endpoint with a query or fragment is a config error. The URL check on saving a stream now covers an S3 stream with no endpoint. With no endpoint, S3 destinations and the S3 anchor now work with a bucket name that has dots (sent path-style, as S3's certificate does not cover it) and in the China regions (`amazonaws.com.cn`).
