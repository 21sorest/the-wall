-- How many walls were built each day (UTC), saved or not. Only the total, nothing about the wall or who built it.
CREATE TABLE made (day TEXT PRIMARY KEY, walls INTEGER NOT NULL);
