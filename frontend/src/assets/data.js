import { LuFeather, LuHeading, LuImage, LuScanLine, LuEraser, LuFileCheck } from 'react-icons/lu'

export const AiToolsData = [
  {
    slug: 'generate-article', title: 'Article writer', Icon: LuFeather, action: 'Write article',
    description: 'Turn a topic into a structured first draft.',
    example: 'How to plan a weekend on the Amalfi Coast without a car',
    label: 'Topic and instructions', option: 'Article length',
    choices: ['Short (500–800 words)', 'Medium (800–1200 words)', 'Long (1200+ words)'],
    prompt: (topic, length) => `Write an article about ${topic}. Length — ${length}.`, queue: true,
  },
  {
    slug: 'blog-title', endpoint: 'generate-blog-title', title: 'Blog titles', Icon: LuHeading, action: 'Generate titles',
    description: 'Find a headline that fits your audience.',
    example: 'A guide to building a balcony garden in a small city apartment',
    label: 'Topic or keyword', option: 'Category',
    choices: ['General', 'Technology', 'Health', 'Travel', 'Finance', 'Education', 'Food', 'Lifestyle', 'Entertainment', 'Sports'],
    prompt: (topic, category) => `Suggest five distinct blog titles for ${topic} in the ${category} category.`, queue: true,
  },
  {
    slug: 'generate-image', title: 'Image studio', Icon: LuImage, action: 'Create image',
    description: 'Describe a scene and choose a visual style.',
    example: 'An orange sailboat in a quiet bay at dawn, soft light and pine trees',
    label: 'Image description', option: 'Style', image: true,
    choices: ['Realistic', 'Cartoon', 'Ghibli', 'Anime', 'Fantasy', '3D', 'Portrait'],
    prompt: (topic, style) => `${topic}. Style — ${style}.`,
  },
  {
    slug: 'remove-bg', endpoint: 'remove-image-bg', title: 'Background removal', Icon: LuScanLine, action: 'Remove background',
    description: 'Isolate a subject for a clean product shot.', image: true, upload: 'image',
  },
  {
    slug: 'remove-object', endpoint: 'remove-image-object', title: 'Object removal', Icon: LuEraser, action: 'Remove object',
    description: 'Erase a distraction from your photo.', image: true, upload: 'image',
    label: 'Object to remove', example: 'signpost',
  },
  {
    slug: 'review-resume', title: 'Resume review', Icon: LuFileCheck, action: 'Review resume',
    description: 'Get practical feedback on a PDF resume.', upload: 'resume',
  },
]
