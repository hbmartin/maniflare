CREATE INDEX `user_notifications_unseen_created` ON `user_notifications` (`user_id`,(data ->> 'createdTime'),`notification_id`) WHERE coalesce(data ->> 'isSeen', 0) = 0;
