-- Shared flats: a home can be let whole, or as a spot in a private or shared room. Existing rows stay "whole home".
ALTER TABLE "Listing" ADD COLUMN "stayType" TEXT NOT NULL DEFAULT 'WHOLE_HOME';
ALTER TABLE "Listing" ADD COLUMN "spotsFree" INTEGER;
ALTER TABLE "Listing" ADD COLUMN "currentResidents" INTEGER;
ALTER TABLE "Listing" ADD COLUMN "residentGroup" TEXT;
ALTER TABLE "Listing" ADD COLUMN "residentOccupation" TEXT;
ALTER TABLE "Listing" ADD COLUMN "roomLock" BOOLEAN;
ALTER TABLE "Listing" ADD COLUMN "bathroom" TEXT;
ALTER TABLE "Listing" ADD COLUMN "residentsDeclaredAt" TIMESTAMP(3);
ALTER TABLE "Requirement" ADD COLUMN "openTo" TEXT[] DEFAULT ARRAY['WHOLE_HOME']::TEXT[];
