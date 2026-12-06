require('dotenv').config();
const express = require('express');
const path = require('path');
const axios = require('axios');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const fs = require('fs');
const crypto = require('crypto');
const { promisify } = require('util');
const mongoose = require('mongoose');
const Location = require('./models/location');
const User = require('./models/user');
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

// Store persistent accounts and emergency contacts in MongoDB; hash account passwords with scrypt.
const scrypt = promisify(crypto.scrypt);
const hashPassword = async password => {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64);
  return `${salt}:${hash.toString('hex')}`;
};
const verifyPassword = async (password, storedHash) => {
  const [salt, hashHex] = String(storedHash || '').split(':');
  if (!salt || !/^[a-f0-9]{128}$/i.test(hashHex || '')) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return crypto.timingSafeEqual(expected, actual);
};
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, message: 'Too many account attempts. Please try again later.' }
});

// Keep the original development admin login available.
const developmentUsers = [{ username: 'admin', password: '1234', role: 'admin', emergencyContacts: [] }];

app.post("/api/login", authLimiter, async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const developmentUser = developmentUsers.find(user => user.username === username && user.password === password);
  if (developmentUser) {
    return res.json({ success: true, message: 'Login successful', role: developmentUser.role, emergencyContacts: [] });
  }
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: 'Account storage is unavailable. Please try again shortly.' });
  }
  try {
    const user = await User.findOne({ username }).lean();
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({
        success: false,
        message: 'Invalid username or password. If you signed up before persistent accounts were enabled, please create the account again.'
      });
    }
    res.json({
      success: true,
      message: 'Login successful',
      role: user.role || 'user',
      emergencyContacts: user.emergencyContacts || []
    });
  } catch (error) {
    console.error('Login failed:', error.message);
    res.status(500).json({ success: false, message: 'Unable to sign in right now.' });
  }
});

app.post("/api/signup", authLimiter, async (req, res) => {
  const { username, password, role, emergencyContacts } = req.body;
  const cleanUsername = String(username || '').trim().toLowerCase();
  const cleanPassword = String(password || '');
  if (!cleanUsername || !cleanPassword) {
    return res.status(400).json({ success: false, message: "All fields required." });
  }
  if (cleanUsername.length > 80) {
    return res.status(400).json({ success: false, message: 'Username must be 80 characters or fewer.' });
  }
  if (!['user', 'advocate', 'organization'].includes(role || 'user')) {
    return res.status(400).json({ success: false, message: 'Choose a valid account role.' });
  }
  const contacts = (Array.isArray(emergencyContacts) ? emergencyContacts : []).slice(0, 2).map(contact => ({
    name: String(contact?.name || "").trim().slice(0, 80),
    phone: String(contact?.phone || "").replace(/[\s().-]/g, "")
  }));
  if (!contacts.length || contacts.some(contact =>
    !contact.name || !/^\+?[1-9]\d{7,14}$/.test(contact.phone)
  )) {
    return res.status(400).json({
      success: false,
      message: "Add at least one family contact with a valid international phone number."
    });
  }
  if (developmentUsers.some(user => user.username.toLowerCase() === cleanUsername.toLowerCase())) {
    return res.status(409).json({ success: false, message: 'User already exists.' });
  }
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: 'Account storage is unavailable. Please try again shortly.' });
  }
  try {
    const user = await User.create({
      username: cleanUsername,
      passwordHash: await hashPassword(cleanPassword),
      role: role || 'user',
      emergencyContacts: contacts
    });
    res.status(201).json({
      success: true,
      message: 'Signup successful',
      role: user.role,
      emergencyContacts: user.emergencyContacts
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'User already exists.' });
    }
    console.error('Signup failed:', error.message);
    res.status(500).json({ success: false, message: 'Unable to create the account right now.' });
  }
});

// The phone is supplied through server configuration; never hard-code it in the client.
app.get("/api/sos-settings", (req, res) => {
  const adminPhones = String(process.env.SOS_ADMIN_PHONES || process.env.SOS_ADMIN_PHONE || "")
    .split(",")
    .map(phone => phone.replace(/[\s().-]/g, ""))
    .filter(phone => /^\+?[1-9]\d{7,14}$/.test(phone));
  res.json({ adminPhones });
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
