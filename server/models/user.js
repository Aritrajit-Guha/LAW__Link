const mongoose = require('mongoose');

const emergencyContactSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  phone: { type: String, required: true, trim: true, maxlength: 16 }
}, { _id: false });

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
  passwordHash: { type: String, required: true },
  role: { type: String, default: 'user', maxlength: 40 },
  emergencyContacts: {
    type: [emergencyContactSchema],
    default: [],
    validate: [contacts => contacts.length <= 2, 'At most two emergency contacts can be saved.']
  }
}, { timestamps: true });

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
