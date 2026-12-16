-- M2: new tick-box section ACS-14 "Eye tests: IOP, keratometry, A-scan and IOL power".
-- Existing users get it as they had "Vision and refraction" (ACS-03) or "Eye examination" (ACS-06),
-- so nobody loses a test they could record before. Admins can change it in Users.
INSERT INTO "user_grant" ("user_id", "section", "can_view", "can_edit")
SELECT "user_id", 'ACS-14', bool_or("can_view" OR "can_edit"), bool_or("can_edit")
FROM "user_grant"
WHERE "section" IN ('ACS-03', 'ACS-06')
GROUP BY "user_id"
ON CONFLICT ("user_id", "section") DO NOTHING;
