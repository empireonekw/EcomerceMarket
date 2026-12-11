import mongoose from 'mongoose';

const { Schema } = mongoose;

// A blog post (Admin → Blog, shown at /blog/<slug>). `content` uses the same simple formatting as product
// descriptions (lib/rich-text.js: **bold**, lists, "### Heading"), stored as text, never HTML.
const postSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 150 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 120 },
    excerpt: { type: String, trim: true, maxlength: 300, default: '' }, // the summary on /blog and in Google
    content: { type: String, required: true, maxlength: 50_000 },
    coverImage: { type: String, trim: true, default: '' },
    isPublished: { type: Boolean, default: false },
    publishedAt: Date, // set the first time it's published
  },
  { timestamps: true, versionKey: false },
);

postSchema.index({ isPublished: 1, publishedAt: -1 }); // /blog, newest first

export default mongoose.models.Post || mongoose.model('Post', postSchema);
