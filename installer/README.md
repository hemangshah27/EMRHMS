# Installer (milestone M5)

Signed Windows installer (MSI) that sets up, on the chosen server PC: PostgreSQL 16 as its own
service bound to localhost, the AVC EMR server as a Windows service (WinSW), the HTTPS certificate
for the clinic LAN, the two database roles (`docs/database-roles.sql`), WAL archiving for hourly
backups, and the first-run wizard. Plus a one-page client setup for the other PCs.
