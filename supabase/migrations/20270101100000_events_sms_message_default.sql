-- Change only the INSERT default for new events. Existing rows keep their saved sms_message.
ALTER TABLE public.events
  ALTER COLUMN sms_message SET DEFAULT 'Thanks for having fun with Fun Frame Photo at {event_name}! Here''s your photo: {image_url}';
