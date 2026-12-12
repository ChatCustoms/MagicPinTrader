-- Opt-in: let other traders see this user's wishlist on their Matches tab.
-- Off for everyone (wishlists stay private unless the user turns this on).
-- Additive only; "User" already has row-level security enabled.
ALTER TABLE "User" ADD COLUMN "shareWishlist" BOOLEAN NOT NULL DEFAULT false;
