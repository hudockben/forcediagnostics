-- A sticker or plate logged on a NUSR sale's form is tied to the sale
-- (0055). app_user ties one on hand to the sale it's handed out with, and
-- unties an entry when its sale is removed: it was handed out all the
-- same. Never to another shop's sale (its foreign key on sale and shop sees
-- to that).
GRANT UPDATE ("sale_id") ON "sticker_plate_log" TO app_user;
