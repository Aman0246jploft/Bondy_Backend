require("dotenv").config();
const express = require("express");
const cors = require("cors");
const errorHandler = require("./utils/errorHandler");
const controllers = require("./routes/index");
const path = require("path");
const app = express();
const http = require("http");
const jwtVerification = require("./middlewares/jwtVerification");
require("./cron/eventStatus.cron");
require("./cron/courseStatus.cron");
require("./cron/bookingCleanup.cron");
require("./cron/cronReferralValidation.js");


// const requestLogger = require('./middlewares/requestLogger');
const server = http.createServer(app);
const initSocket = require("./socket/index");
const io = initSocket(server);
app.set("io", io);

app.use(cors());
const { PORT, API_END_POINT_V1 } = process.env;
app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));
app.use(express.json());
app.use("/uploads", express.static(path.join(process.cwd(), "uploads"), { maxAge: "7d", etag: true }));
app.use(jwtVerification());
// app.use(requestLogger);

// Loop through the controllers and register routes
for (const [route, controller] of Object.entries(controllers)) {
  console.log(`${API_END_POINT_V1}${route}`);
  app.use(`${API_END_POINT_V1}${route}`, controller);
}

app.use(errorHandler);
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is up and running on port ${PORT}! 🚀`);
});
