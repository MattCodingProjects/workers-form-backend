ALTER TABLE submissions ADD COLUMN is_spam INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN spam_reason TEXT;
CREATE INDEX idx_submissions_form_spam ON submissions(form_id, is_spam, id);
