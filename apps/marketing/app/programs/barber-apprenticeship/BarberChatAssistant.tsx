'use client';

import { useState, useRef, useEffect } from 'react';
import { X, Send, Minimize2, Maximize2, Scissors } from 'lucide-react';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import {
  answerBarberQuestion,
  classifyBarberIntent,
  BARBER_INTENT_QUESTION,
  type BarberIntent,
} from '@/lib/assistant/barber-intent';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

const BARBER_WELCOME = `Hi! I can answer questions about the Barber Apprenticeship — for future students and for shop owners who want to host apprentices.

Tell me what you'd like to know, and whether you're asking as a student or as a shop.`;

export default function BarberChatAssistant() {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', content: BARBER_WELCOME },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // Intent is classified BEFORE any FAQ answer (register Section 14). Until
  // the asker's intent is known, the assistant asks the one intent question —
  // it never guesses a bank, so a shop owner can never be handed the student
  // financial-aid loop by a keyword collision.
  const [intent, setIntent] = useState<BarberIntent>('unknown');
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const pushAssistant = (content: string) =>
    setMessages((prev) => [...prev, { role: 'assistant', content }]);

  const answerWithIntent = async (confirmed: BarberIntent, question: string) => {
    const faqAnswer = answerBarberQuestion(confirmed, question);
    if (faqAnswer) {
      setTimeout(() => {
        pushAssistant(faqAnswer);
        setIsLoading(false);
      }, 400);
      return;
    }
    // Fall back to AI — WITH the confirmed intent attached, so the model
    // answers the person in their own role.
    try {
      const response = await fetch('/api/chat/avatar-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: question,
          context: 'barber',
          intent: confirmed,
          history: messages.slice(-6),
        }),
      });
      const data = await response.json();
      if (data.error) {
        pushAssistant(
          `I'm not sure about that. For specific questions, please contact us at ${PLATFORM_DEFAULTS.mainPhone} or email our contact form.`,
        );
      } else {
        pushAssistant(data.message);
      }
    } catch {
      pushAssistant(
        `I'm having trouble connecting. Please try again or contact us at ${PLATFORM_DEFAULTS.mainPhone}.`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSend = async (raw?: string) => {
    const userMessage = (raw ?? input).trim();
    if (!userMessage || isLoading) return;

    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: userMessage }]);
    setIsLoading(true);

    // A strong role signal in any message (re)classifies intent — including a
    // person correcting us mid-conversation.
    const signaled = classifyBarberIntent(userMessage);
    let effective = intent;
    if (signaled !== 'unknown') {
      effective = signaled;
      if (signaled !== intent) setIntent(signaled);
    }

    if (effective === 'unknown') {
      // No intent yet: ask the one question and hold theirs for the answer.
      setPendingQuestion(userMessage);
      setTimeout(() => {
        pushAssistant(BARBER_INTENT_QUESTION);
        setIsLoading(false);
      }, 300);
      return;
    }

    const question = pendingQuestion ?? userMessage;
    if (pendingQuestion) setPendingQuestion(null);
    await answerWithIntent(effective, question);
  };

  // Quick action buttons
  const quickActions = [
    { label: 'Program Cost', query: 'How much does it cost as a student?' },
    { label: 'Payment Plans', query: 'What payment plans are available for students?' },
    { label: 'Requirements', query: 'What are the student requirements?' },
    { label: 'How to Start', query: 'I want to become a barber — how do I get started?' },
    { label: 'For Shop Owners', query: 'I own a barbershop — how does hosting apprentices work?' },
  ];

  if (!isOpen) {
    return (
      <button
        onClick={() => setIsOpen(true)}
        className="fixed bottom-6 right-6 z-50 flex items-center gap-3 bg-brand-blue-600 hover:bg-brand-blue-700 text-white px-5 py-3 rounded-full shadow-lg transition-all hover:scale-105"
      >
        <div className="relative">
          <Scissors className="w-6 h-6" />
          <span className="absolute -top-1 -right-1 w-3 h-3 bg-brand-green-500 rounded-full animate-pulse" />
        </div>
        <span className="font-medium">Questions?</span>
      </button>
    );
  }

  return (
    <div
      className={`fixed bottom-6 right-6 z-50 w-[calc(100%-3rem)] sm:w-96 bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden transition-all ${
        isMinimized ? 'h-14' : 'h-[500px]'
      }`}
    >
      {/* Header */}
      <div className="bg-gradient-to-r from-brand-blue-600 to-brand-blue-700 text-white p-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-white rounded-full flex items-center justify-center">
            <Scissors className="w-4 h-4" />
          </div>
          <div>
            <div className="font-semibold text-sm">Barber Program Assistant</div>
            <div className="text-xs text-brand-blue-200">Ask me anything</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            className="p-1.5 hover:bg-brand-blue-500 rounded-full transition-colors"
          >
            {isMinimized ? <Maximize2 className="w-4 h-4" /> : <Minimize2 className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setIsOpen(false)}
            className="p-1.5 hover:bg-brand-blue-500 rounded-full transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!isMinimized && (
        <>
          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3 h-[340px] bg-white">
            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-5/6 px-3 py-2 rounded-2xl text-sm whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-brand-blue-600 text-white rounded-br-md'
                      : 'bg-white text-slate-800 border border-slate-200 rounded-bl-md shadow-sm'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-white text-slate-500 px-4 py-2 rounded-2xl rounded-bl-md border border-slate-200 shadow-sm">
                  <div className="flex gap-1">
                    <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                    <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                    <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                  </div>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick Actions */}
          {messages.length <= 2 && (
            <div className="px-3 py-2 border-t border-slate-100 bg-white">
              <div className="flex flex-wrap gap-2">
                {quickActions.map((action, i) => (
                  <button
                    key={i}
                    onClick={() => void handleSend(action.query)}
                    className="text-xs px-3 py-1.5 bg-brand-blue-50 text-brand-blue-700 rounded-full hover:bg-brand-blue-100 transition"
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Input */}
          <div className="p-3 border-t border-slate-200 bg-white">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about the program..."
                className="flex-1 px-3 py-2 border border-slate-300 rounded-full text-sm focus:outline-none focus:ring-2 focus:ring-brand-blue-500 focus:border-transparent"
                disabled={isLoading}
              />
              <button
                type="submit"
                disabled={isLoading || !input.trim()}
                className="p-2 bg-brand-blue-600 text-white rounded-full hover:bg-brand-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
