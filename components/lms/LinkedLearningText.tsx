import { learningTextParts } from '@/lib/lms/learning-links';

export default function LinkedLearningText({ text }: { text: string }) {
  return <>{learningTextParts(text).map((part, index) => part.href ? (
    <a key={index} href={part.href}
      {...(/^https?:/i.test(part.href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="break-words font-semibold text-blue-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
      {part.text}
    </a>
  ) : part.text)}</>;
}
