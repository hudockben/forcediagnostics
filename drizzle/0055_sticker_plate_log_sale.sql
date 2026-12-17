ALTER TABLE "sticker_plate_log" ADD COLUMN "sale_id" uuid;--> statement-breakpoint
ALTER TABLE "sticker_plate_log" ADD CONSTRAINT "sticker_plate_log_sale_shop_fk" FOREIGN KEY ("sale_id","shop_id") REFERENCES "public"."unit_sales"("id","shop_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sticker_plate_log_sale" ON "sticker_plate_log" USING btree ("sale_id");