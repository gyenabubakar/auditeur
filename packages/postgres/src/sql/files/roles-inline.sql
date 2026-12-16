-- Inline sealing: the app seals its own entries, so it needs the sealer's rights on seals and heads.
grant insert on {{seals}} to auditeur_writer;
grant select, insert, update on {{heads}} to auditeur_writer;
