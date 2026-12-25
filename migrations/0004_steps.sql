-- How many times a day (UTC) visitors reached each step of making a wall. Only totals, nothing about who.
CREATE TABLE steps (day TEXT NOT NULL, step TEXT NOT NULL, times INTEGER NOT NULL, PRIMARY KEY (day, step));
