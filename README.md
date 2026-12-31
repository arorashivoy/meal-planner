# Meal Planner

A small web app for the home. It has two parts:

- **Meals:** breakfast, lunch and dinner for each day of a week. Click a field and type. The app saves by itself.
- **To order:** a list of ingredients that you add by hand. Tick an ingredient when you order it.

The layout is made for a phone first. A wide screen shows the meals and the list side by side.

The app needs only Node.js. It has no dependencies. An open page reads the data again every 10 seconds.

## Run

    node server.js

Open `http://localhost:8094`. `PORT` changes the port and `DATA_DIR` changes the data folder.

The app has no login. All devices on the home network can read and change the plan. Do not make it public without a login in front of it.

## Service

    cp systemd/meal-planner.service ~/.config/systemd/user/
    systemctl --user daemon-reload
    systemctl --user enable --now meal-planner.service

## Data and tests

All data is in `data/planner.json`. Git ignores this folder. To run the tests: `node --test`.
