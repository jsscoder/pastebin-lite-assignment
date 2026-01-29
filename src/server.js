const express = require("express");
const cors = require("cors");
const health = require("./routes/health");
const pastes = require("./routes/pastes");

const app = express();

app.use(cors());
app.use(express.json()); // 🔥 THIS FIXES YOUR ERROR

app.use("/api", health);
app.use("/api", pastes);
app.use("/", pastes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log("Server running on", PORT);
});
