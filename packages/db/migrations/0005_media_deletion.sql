-- Once committed, this marker outlives failed disk/S3 deletes until an explicit retry.
ALTER TABLE media ADD COLUMN deleting boolean NOT NULL DEFAULT false;
