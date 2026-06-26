const axios = require("axios");
const jwt = require("jsonwebtoken");
const cookieParser = require("cookie-parser");
require("dotenv").config();
const express = require("express");
const app = express();

const cors = require("cors");
const corsOptions = {
  origin: `${process.env.FRONTEND_URL}`,
  credentials: true,
  optionSuccessStatus: 200,
};

app.use(cors(corsOptions));
app.use(express.json());
app.use(cookieParser());

const { initializeDatabase } = require("./db/db.connect");
const Lead = require("./models/lead.model");
const SalesAgent = require("./models/salesAgent.model");
const Comment = require("./models/comment.model");
const Neraxis_User = require("./models/user.model")

initializeDatabase();

// google auth

const verifyUser = (req, res, next) => {
  try {
    const token = req.cookies.token;

    if (!token) {
      return res.status(401).json({ error: "Not logged in" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    req.user = decoded;

    next();
  } catch (error) {
    return res.status(401).json({ error: "Invalid token" });
  }
};


app.get("/auth/google", (req, res) => {
  const googleAuthUrl = `https://accounts.google.com/o/oauth2/auth?client_id=${process.env.GOOGLE_CLIENT_ID}&redirect_uri=${process.env.BACKEND_URL}/auth/google/callback&response_type=code&scope=profile email`;

  res.redirect(googleAuthUrl);
});

app.get("/auth/google/callback", async (req, res) => {
  const { code } = req.query;
  if (!code) {
    return res.status(400).send("Authorization code not provided");
  }

  let accessToken;

  try {
    const tokenResponse = await axios.post(
      "https://oauth2.googleapis.com/token",
      new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        code,
        redirect_uri: `${process.env.BACKEND_URL}/auth/google/callback`,
        grant_type: "authorization_code",
      }),
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    );

    accessToken = tokenResponse.data.access_token;

    const userRes = await axios.get(
      "https://www.googleapis.com/oauth2/v2/userinfo",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );

    const user = userRes.data;

    const { id, email, name } = userRes.data;

    let dbUser = await Neraxis_User.findOne({ googleId: id });
    if (!dbUser) {
      dbUser = await Neraxis_User.create({
        googleId: id,
        email,
        name,
      });
    }

    console.log("DB User:", dbUser);

    const token = jwt.sign({ userId: dbUser._id }, process.env.JWT_SECRET, {
      expiresIn: "1d",
    });

    res.cookie("token", token, {
  httpOnly: true,
  secure: true,
  sameSite: "None",
  path: "/",
  maxAge: 24 * 60 * 60 * 1000,
});

    return res.redirect(`${process.env.FRONTEND_URL}`);
  } catch (error) {
    console.error(
      "Error exchanging authorization code for access token:",
      error,
    );
    return res
      .status(500)
      .send("Failed to exchange authorization code for access token");
  }
});


app.get("/auth/me", verifyUser, async (req, res) => {
  try {
    const user = await Neraxis_User.findById(req.user.userId).select(
      "name email",
    );

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    res.json({
      success: true,
      user,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: "Failed to fetch user",
    });
  }
});

app.post("/auth/logout", (req, res) => {
  res.clearCookie("token", {
    httpOnly: true,
    secure: true,
    sameSite: "None",
    path: "/",
  });

  res.json({
    success: true,
    message: "Logged out",
  });
});

// SalesAgent apis
// get SalesAgent

async function getAllAgents() {
  try {
    const allAgents = await SalesAgent.find();
    return allAgents;
  } catch (error) {
    throw error;
  }
}

app.get("/agents", verifyUser, async (req, res) => {
  try {
    const agents = await getAllAgents();
    if (agents.length != 0) {
      res.json(agents);
    } else {
      res.status(404).json({ error: "No Agent found." });
    }
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch agents." });
  }
});

// get agent by id

async function getAgentDetailsById(agentId) {
  try {
    const agentData = await SalesAgent.findById(agentId);
    return agentData;
  } catch (error) {
    throw error;
  }
}

app.get("/agents/:id", verifyUser, async (req, res) => {
  try {
    const agentData = await getAgentDetailsById(req.params.id);
    if (agentData) {
      res.json(agentData);
    } else {
      res.status(404).json({ error: "Agent not found." });
    }
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch agent" });
  }
});

// post salesAgent

async function createNewAgent(newAgent) {
  try {
    const agent = new SalesAgent(newAgent);
    const savedAgent = await agent.save();
    return savedAgent;
  } catch (error) {
    throw error;
  }
}

app.post("/agents", verifyUser, async (req, res) => {
  try {
    const savedAgent = await createNewAgent(req.body);
    res.status(201).json({
      message: "Agent added successfully",
      agent: savedAgent,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({
        error: "Invalid input: 'email' or 'name' must be valid.",
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        error: `Sales agent with email '${req.body.email}' already exists.`,
      });
    }

    res.status(500).json({ error: "Failed to add Agent" });
  }
});

// delete a SalesAgent

async function deleteAgent(agentId) {
  try {
    const deletedAgent = await SalesAgent.findByIdAndDelete(agentId);
    return deletedAgent;
  } catch (error) {
    throw error;
  }
}

app.delete("/agents/:id", verifyUser, async (req, res) => {
  try {
    const deletedAgent = await deleteAgent(req.params.id);

    if (!deletedAgent) {
      return res
        .status(404)
        .json({ error: `Agent with id ${req.params.id} not found.` });
    }

    return res
      .status(200)
      .json({ message: "Agent deleted successfully.", agent: deletedAgent });
  } catch (error) {
    res
      .status(500)
      .json({ error: `Failed to delete Agent with id ${req.params.id}` });
  }
});

// Lead Routes apis
// get leads

async function getAllLeads() {
  try {
    const allLeads = await Lead.find().populate("salesAgent");
    return allLeads;
  } catch (error) {
    throw error;
  }
}

app.get("/leads", verifyUser, async (req, res) => {
  try {
    const leads = await getAllLeads();
    if (leads.length != 0) {
      res.json(leads);
    } else {
      res.status(404).json({ error: "No Lead Found." });
    }
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch leads." });
  }
});

// post Lead

async function createLead(newLead) {
  try {
    if (newLead.status === "Closed") {
      newLead.closedAt = new Date();
    }
    const lead = new Lead(newLead);
    const savedLead = await lead.save();
    return savedLead;
  } catch (error) {
    console.log("error -->", error);
    throw error;
  }
}

app.post("/leads", verifyUser, async (req, res) => {
  try {
    const newLead = req.body;
    const savedLead = await createLead(newLead);
    if (!savedLead) {
      return res.status(400).json({ error: "Invalid Input. Please check." });
    }

    res
      .status(201)
      .json({ message: "Lead added Successfully", lead: savedLead });
  } catch (error) {
    res.status(500).json({ error: "Failed to add a lead." });
  }
});

// get lead Details by id

async function getLeadDetails(leadId) {
  try {
    const leadData = await Lead.findById(leadId);
    return leadData;
  } catch (error) {
    throw error;
  }
}

app.get("/leads/:id", verifyUser, async (req, res) => {
  try {
    const leadData = await getLeadDetails(req.params.id);
    if (leadData) {
      res.json(leadData);
    } else {
      res.status(404).json({ error: "Lead not found." });
    }
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch lead" });
  }
});

// delete a lead

async function deleteLead(leadId) {
  try {
    const deletedLead = await Lead.findByIdAndDelete(leadId);
    return deletedLead;
  } catch (error) {
    throw error;
  }
}

app.delete("/leads/:id", verifyUser, async (req, res) => {
  try {
    const deletedLead = await deleteLead(req.params.id);

    if (!deletedLead) {
      return res
        .status(404)
        .json({ error: `Lead with id ${req.params.id} not found.` });
    }

    return res
      .status(200)
      .json({ message: "Lead deleted successfully.", lead: deletedLead });
  } catch (error) {
    res
      .status(500)
      .json({ error: `Failed to delete lead with id ${req.params.id}` });
  }
});

// Update a Lead

async function updateLeadById(leadId, dataToUpdate) {
  const lead = await Lead.findById(leadId);
  if (!lead) return null;

  Object.assign(lead, dataToUpdate);

  if (lead.status === "Closed" && !lead.closedAt) {
    lead.closedAt = new Date();
  }

  if (lead.status !== "Closed") {
    lead.closedAt = undefined;
  }

  return await lead.save();
}

// async function updateLeadById(leadId, dataToUpdate) {
//   try {
//     const updatedLead = await Lead.findByIdAndUpdate(
//       leadId,
//       {
//         $set: dataToUpdate,
//         $currentDate: { updatedAt: true },
//       },
//       { new: true, runValidators: true }
//     );
//     return updatedLead;
//   } catch (error) {
//     console.error("error", error);
//   }
// }

app.put("/leads/:id", verifyUser, async (req, res) => {
  try {
    const updatedLead = await updateLeadById(req.params.id, req.body);
    if (updatedLead) {
      res
        .status(200)
        .json({ message: "Lead updated Successfully.", lead: updatedLead });
    } else {
      res.status(404).json({ error: "Lead not found." });
    }
  } catch (error) {
    res.status(500).json({ error: "Failed to update lead" });
  }
});

// Comment Apis
// post comment apis

async function postComment(leadId, agentId, commentText) {
  try {
    const newComment = new Comment({
      lead: leadId,
      author: agentId,
      commentText: commentText,
    });
    const savedComment = await newComment.save();
    return savedComment;
  } catch (error) {
    throw error;
  }
}

app.post("/leads/:id/comments", verifyUser, async (req, res) => {
  try {
    const { author, commentText } = req.body;

    const savedComment = await postComment(req.params.id, author, commentText);
    res
      .status(201)
      .json({ message: "Comment added Successfully", comment: savedComment });
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: "Failed to comment" });
  }
});

// get all comments of a lead

async function getAllCommentsOfLead(leadId) {
  try {
    const lead = await Comment.find({ lead: leadId }).populate("author");
    return lead;
  } catch (error) {
    throw error;
  }
}

app.get("/leads/:id/comments", verifyUser, async (req, res) => {
  try {
    const lead = await getAllCommentsOfLead(req.params.id);

    if (!lead) {
      return res.status(404).json({ error: "Lead not found." });
    }

    res.json(lead);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch comments" });
  }
});

// Get Total Leads in Pipeline

async function getAllLeadsInPipeline() {
  try {
    const totalLeads = await Lead.countDocuments();
    return totalLeads;
  } catch (error) {
    throw error;
  }
}

app.get("/report/pipeline", verifyUser, async (req, res) => {
  try {
    const totalLeads = await getAllLeadsInPipeline();
    if (totalLeads) {
      res.status(200).json({ totalLeadsInPipeline: totalLeads });
    } else {
      res.status(404).json({ error: "Total Leads in pipeline not found." });
    }
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch total Leads in Pipeline" });
  }
});

//get closed leads in the pipeline;
const closedLeadInPipeline = async () => {
  try {
    const totalClosedLead = await Lead.countDocuments({ status: "Closed" });
    return totalClosedLead;
  } catch (error) {
    console.log(error, "error");
  }
};

app.get("/report/pipeline/closed", verifyUser, async (req, res) => {
  try {
    const closedLeads = await closedLeadInPipeline();
    if (closedLeads) {
      res.status(200).json({ totalClosedInPipeline: closedLeads });
    } else {
      res
        .status(404)
        .json({ error: "Total Closed Leads in pipeline is not found." });
    }
  } catch (error) {
    res.status(500).json({ error: "Cannot fetch total Closed Leads." });
  }
});

// Get Leads Closed Last Week

async function getClosedLeadInWeek() {
  try {
    const today = new Date();
    // console.log(today)
    const sevenDaysAgo = new Date(today);
    sevenDaysAgo.setDate(today.getDate() - 7);
    // console.log(sevenDaysAgo)

    const count = await Lead.countDocuments({
      status: "Closed",
      closedAt: { $gte: sevenDaysAgo },
    });
    // console.log(count);
    return count;
  } catch (error) {
    throw error;
  }
}

app.get("/report/last-week", verifyUser, async (req, res) => {
  try {
    const leadsData = await getClosedLeadInWeek();

    res.json({
      totalClosedLastWeek: leadsData,
    });
  } catch (error) {
    res.status(500).json({
      error: "Failed to fetch report of last week.",
    });
  }
});

// get leads closedBy salesAgent

async function getClosedLeadsByAgents() {
  try {
    const leads = await Lead.find({ status: "Closed" }).populate(
      "salesAgent",
      "name"
    );

    const result = leads.reduce((acc, lead) => {
      const agentName = lead.salesAgent?.name || "Unknown";

      acc[agentName] = (acc[agentName] || 0) + 1;
      return acc;
    }, {});

    return Object.entries(result).map(([agentName, count]) => ({
      agentName,
      count,
    }));
  } catch (error) {
    throw error;
  }
}

app.get("/report/closed-by-agent", verifyUser, async (req, res) => {
  try {
    const data = await getClosedLeadsByAgents();
    if (data) {
      res.json(data);
    } else {
      res.status(404).json({ error: "Closed leads not found." });
    }
  } catch (error) {
    res.json(500).json({ error: "Failed to fetch leads by agent" });
  }
});

// Start the server

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
