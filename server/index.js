require('dotenv').config();
const express = require('express');
const path = require('path');
const axios = require('axios');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const fs = require('fs');
const Location = require('./models/location');
const { v4: uuidv4 } = require('uuid');
const connectDB = require('./db');

const app = express();
const PORT = process.env.PORT || 5000;
const scrapeKanoonReferences = require('./KannonScraper');

// === CORS SETUP (MUST COME FIRST) ===
const allowedOrigins = [
  'http://localhost:5000',
  'http://localhost:3000',
  'https://law-link-aritra.vercel.app',
  'https://legal-genie-phi.vercel.app'
];

app.use(cors({
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      console.log(`❌ CORS blocked origin: ${origin}`);
      callback(new Error('Not allowed by CORS'));
    }
  },
  methods: ['GET', 'POST'],
  credentials: true
}));

// === Middleware ===
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Never expose uploaded evidence or local report records through Express static hosting.
app.use('/uploads', (req, res) => res.sendStatus(404));
app.use(express.static(path.join(__dirname, '../public')));

// === Connect to MongoDB ===
connectDB();

// === In-Memory User Auth ===
let users = [{ username: "admin", password: "1234" }];

app.post("/api/login", (req, res) => {
  const { username, password } = req.body;
  const user = users.find(u => u.username === username && u.password === password);
  if (user) {
    res.json({ success: true, message: "Login successful" });
  } else {
    res.status(401).json({ success: false, message: "Invalid credentials" });
  }
});

app.post("/api/signup", (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ success: false, message: "All fields required." });
  }
  const exists = users.find(u => u.username === username);
  if (exists) {
    return res.status(400).json({ success: false, message: "User already exists." });
  }
  users.push({ username, password });
  res.json({ success: true, message: "Signup successful" });
});

// === Rate Limiting ===
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many requests. Please try again later.'
});

// === Location Update API ===
app.post('/api/update-location', async (req, res) => {
  const { userId, lat, long, timestamp, trackId, emergencyContacts } = req.body;
  if (!userId || !lat || !long || !timestamp || !trackId) {
    return res.status(400).json({ success: false, message: "Missing required fields." });
  }

  try {
    let locationEntry = await Location.findOne({ trackId });

    if (!locationEntry) {
      locationEntry = new Location({
        userId,
        trackId,
        currentLocation: { lat, long, timestamp },
        path: [{ lat, long, timestamp }],
        emergencyContacts: emergencyContacts || []
      });
    } else {
      locationEntry.currentLocation = { lat, long, timestamp };
      locationEntry.path.push({ lat, long, timestamp });
    }

    await locationEntry.save();
    res.json({ success: true });
  } catch (error) {
    console.error("Location update failed:", error.message);
    res.status(500).json({ success: false, message: "Internal server error." });
  }
});

// === Fetch Live Location ===
app.get('/api/live-location/:trackId', async (req, res) => {
  try {
    const locationData = await Location.findOne({ trackId: req.params.trackId });
    if (!locationData) {
      return res.status(404).json({ success: false, message: "Tracking not found." });
    }
    res.json({
      success: true,
      currentLocation: locationData.currentLocation,
      path: locationData.path
    });
  } catch (error) {
    console.error("Error fetching location:", error.message);
    res.status(500).json({ success: false, message: "Internal server error." });
  }
});

// === Multer for File Uploads ===
const upload = multer({ dest: 'uploads/' });

// Bribe and power-abuse reports are stored locally until an official
// submission workflow is configured. Uploaded files remain in uploads/.
const reportUpload = multer({
  dest: 'uploads/bribe-abuse-reports/',
  limits: { files: 3, fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    const allowed = /^(image\/|audio\/|video\/|application\/pdf$)/.test(file.mimetype);
    callback(allowed ? null : new Error('Only images, PDF, audio, and video files are accepted.'), allowed);
  }
});

// === Gemini AI Call Helper ===
const callGemini = async (messages) => {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  try {
    const systemMessage = messages.find(message => message.role === 'system');
    const contents = messages
      .filter(message => message.role !== 'system')
      .map(message => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }]
      }));

    const response = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        ...(systemMessage && {
          systemInstruction: {
            parts: [{ text: systemMessage.content }]
          }
        }),
        contents
      },
      {
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json'
        }
      }
    );

    const text = response.data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || '')
      .join('')
      .trim();

    if (!text) {
      throw new Error('Gemini returned an empty response.');
    }

    return text;
  } catch (error) {
    console.error('Gemini API Error:', error.response?.data || error.message);
    throw new Error('Failed to get AI response. Please try again.');
  }
};

// === AI Assistant with Indian Kanoon Support ===
app.post('/api/ask', apiLimiter, async (req, res) => {
  const question = typeof req.body.question === 'string' ? req.body.question.trim() : '';

  if (!question) {
    return res.status(400).json({ error: 'Question is required.' });
  }
  if (question.length > 2000) {
    return res.status(400).json({ error: 'Please keep your question under 2,000 characters.' });
  }

  try {
    const legalQuery = /\b(law|legal|court|judge|police|fir|ipc|bns|crpc|bnss|evidence act|constitution|article|section|rights?|bail|arrest|complaint|offence|offense|judgment|lawyer|advocate|property dispute|harassment|dowry|divorce|consumer|cybercrime|cheating|contract|employment|warrant)\b/i.test(question);
    let kanoon = { status: 'not_applicable', searchUrl: '', results: [] };
    if (legalQuery) {
      // Search the user's wording directly instead of spending a model call
      // extracting keywords that can omit relevant facts or legal phrases.
      kanoon = await scrapeKanoonReferences(question);
    }

    const sourceContext = kanoon.results.length
      ? kanoon.results.map((result, index) => `[${index + 1}] ${result.title}\n${result.snippet}\nSource: ${result.url}`).join('\n\n')
      : 'No Indian Kanoon search results are available for this answer.';

    const aiAnswer = await callGemini([
      {
        role: 'system',
        content:
          'You are LawLink, an Indian legal information assistant. Give a clear, concise answer in plain language. Use headings or short bullet lists when useful. Distinguish general information from case-specific advice. Do not invent statutes, citations, case names, or quotations. Where relevant, mention current Indian criminal codes (BNS, BNSS, BSA) alongside legacy IPC/CrPC references. Treat Indian Kanoon snippets as unverified source leads, not authoritative facts; cite a result only when its snippet supports the point. If no result supports the answer, say so briefly and do not imply you verified it against Kanoon.'
      },
      { role: 'user', content: `Question:\n${question}\n\nIndian Kanoon search results (use only if relevant):\n${sourceContext}` }
    ], req.headers.origin);

    res.json({ answer: aiAnswer, references: kanoon });

  } catch (error) {
    console.error('❌ AI Ask Error:', error.message);
    res.status(500).json({ error: 'Internal server error. Please try again.' });
  }
});



// === AI Complaint Generator ===
app.post('/api/generate-complaint', apiLimiter, async (req, res) => {
  const { name, incidentDate, location, description } = req.body;

  if (!name || !incidentDate || !location || !description) {
    return res.status(400).json({ error: 'All fields are required.' });
  }

  try {
    const prompt = `Write a formal legal complaint letter in Indian context using:
- Complainant Name: ${name}
- Incident Date: ${incidentDate}
- Location: ${location}
- Description: ${description}`;

    const complaintText = await callGemini([
      { role: 'system', content: 'You are a legal assistant helping write formal Indian legal complaints.' },
      { role: 'user', content: prompt }
    ], req.headers.origin);

    res.json({ success: true, complaintText });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// === Complaint Submission with Media Upload ===
app.post('/api/send-complaint', apiLimiter, upload.fields([
  { name: 'audio', maxCount: 1 },
  { name: 'photo', maxCount: 1 },
  { name: 'video', maxCount: 1 }
]), (req, res) => {
  try {
    const {
      name, incidentDate, location, city, state, country,
      pincode, crimeType, culpritName, incidentTime,
      description, complaintText
    } = req.body;

    if (!name || !incidentDate || !location || !city || !state || !country ||
      !pincode || !crimeType || !description || !complaintText) {
      return res.status(400).json({ success: false, error: 'Missing required fields.' });
    }

    console.log('Complaint Submission:', {
      name, incidentDate, location, city, state, country,
      pincode, crimeType, culpritName, incidentTime, description
    });

    console.log('Files:', req.files);
    console.log('Complaint:', complaintText);

    res.json({ success: true, message: 'Complaint submitted successfully.' });
  } catch (error) {
    console.error('Error in /api/send-complaint:', error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// === Bribe and abuse-of-power report intake ===
app.post('/api/bribe-abuse-reports', apiLimiter, reportUpload.array('evidence', 3), (req, res) => {
  try {
    const { reportType, incidentDate, incidentTime, location, official, description, anonymous, contact } = req.body;
    if (!reportType || !incidentDate || !location || !description) {
      return res.status(400).json({ success: false, error: 'Complete all required report fields.' });
    }
    if (String(description).length > 5000) {
      return res.status(400).json({ success: false, error: 'The description must be 5,000 characters or fewer.' });
    }

    const referenceId = `LL-${Date.now().toString(36).toUpperCase()}-${uuidv4().slice(0, 8).toUpperCase()}`;
    const record = {
      referenceId,
      reportType: String(reportType).slice(0, 80),
      incidentDate: String(incidentDate).slice(0, 20),
      incidentTime: String(incidentTime || '').slice(0, 10),
      location: String(location).slice(0, 180),
      official: String(official || '').slice(0, 120),
      description: String(description).slice(0, 5000),
      anonymous: anonymous === 'true',
      // Honor anonymous mode by discarding any contact information sent.
      contact: anonymous === 'true' ? '' : String(contact || '').slice(0, 160),
      evidence: (req.files || []).map(file => ({
        storedName: file.filename,
        originalName: path.basename(file.originalname).slice(0, 180),
        mimeType: file.mimetype,
        size: file.size
      })),
      receivedAt: new Date().toISOString()
    };
    fs.appendFileSync(path.join(__dirname, '../uploads/bribe-abuse-reports.jsonl'), `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
    console.log(`Bribe/abuse report saved: ${referenceId}`);
    res.status(201).json({
      success: true,
      referenceId,
      message: 'Your report has been saved in LawLink. It has not been sent to an authority.'
    });
  } catch (error) {
    console.error('Error saving bribe/abuse report:', error.message);
    res.status(500).json({ success: false, error: 'The report could not be saved. Please try again.' });
  }
});

// === Mock Voice Log API ===
app.post('/api/voice-log', apiLimiter, (req, res) => {
  if (!req.body.audioFile) {
    return res.status(400).json({ error: 'Audio file is required.' });
  }
  res.json({ success: true, transcription: "Mock transcription for audio." });
});

// === Static Routes ===
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});
app.get('/features/lawlink-bot', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/features/lawlink-bot/index.html'));
});
app.get('/features/complaint-pdf-generator', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/features/complaint-pdf-generator/index.html'));
});
app.get('/features/voice-log', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/features/voice-log/index.html'));
});
app.get('/features/harassment-complaint', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/features/harassment-complaint/index.html'));
});
app.get(['/features/bribe-abuse-reporter', '/features/bribe-abuse-reporter/'], (req, res) => {
  res.sendFile(path.join(__dirname, '../public/features/bribe-abuse-reporter/index.html'));
});

// === 404 Fallback ===
app.use((req, res) => {
  res.status(404).sendFile(path.join(__dirname, '../public/404.html'));
});

// === Start Server ===
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});
