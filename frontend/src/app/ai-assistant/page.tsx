'use client';
import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bot, FileText, Plus, Send, Sparkles, User } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/contexts/auth-context';
import { api } from '@/lib/api';
import type { KnowledgeAnswer } from '@/types';

type Turn = { question: string; response?: KnowledgeAnswer; error?: string };
const starters = ['Summarize the information available in my Knowledge Base.', 'What are the main topics in my uploaded documents?', 'Find information about a particular topic.'];

export default function AiAssistantPage() {
  const { session, loading } = useAuth(); const router = useRouter();
  const [turns, setTurns] = useState<Turn[]>([]); const [question, setQuestion] = useState(''); const [pending, setPending] = useState(false); const [retry, setRetry] = useState(''); const [error, setError] = useState(''); const end = useRef<HTMLDivElement>(null); const busy = useRef(false);
  useEffect(() => { if (!loading && !session) router.replace('/login'); }, [loading, session, router]);
  useEffect(() => { if (typeof end.current?.scrollIntoView === 'function') end.current.scrollIntoView({ behavior: 'smooth' }); }, [turns, pending]);
  async function send(text: string) { const clean = text.trim(); if (!clean || clean.length > 1000 || busy.current) return; busy.current = true; setPending(true); setError(''); setRetry(clean); setQuestion(''); setTurns(v => [...v, { question: clean }]); try { const response = await api.answerKnowledgeQuestion({ question: clean, topK: 5 }); setTurns(v => v.map((t, i) => i === v.length - 1 ? { ...t, response } : t)); setRetry(''); } catch (e) { setError(e instanceof Error ? e.message : 'Unable to reach SupportIQ. Try again.'); setTurns(v => v.map((t, i) => i === v.length - 1 ? { ...t, error: 'Answer unavailable.' } : t)); setQuestion(clean); } finally { busy.current = false; setPending(false); } }
  function submit(e: FormEvent) { e.preventDefault(); void send(question); }
  function key(e: KeyboardEvent<HTMLTextAreaElement>) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(question); } }
  return <AppShell title="AI Assistant"><section className="ai-chat"><header className="ai-chat-head"><div><h2><Sparkles size={20}/> Knowledge Assistant</h2><p>Ask about your organization’s uploaded knowledge documents.</p></div><button className="btn btn-outline" onClick={() => { if (busy.current) return; setTurns([]); setError(''); setRetry(''); setQuestion(''); }}><Plus size={15}/> New chat</button></header>
    <main className="ai-chat-body" aria-live="polite">{turns.length === 0 ? <div className="ai-empty"><span><Bot size={28}/></span><h2>How can I help you today?</h2><p>Ask questions about your organization&apos;s uploaded knowledge documents. SupportIQ retrieves relevant information and generates answers with source references.</p><div className="ai-suggestions">{starters.map(s => <button key={s} onClick={() => { setQuestion(s); }} disabled={pending}><Sparkles size={16}/><span>{s}</span></button>)}</div></div> : turns.map((t,i)=><div className="ai-turn" key={i}><div className="ai-user"><User size={17}/><p>{t.question}</p></div>{t.response&&<article className="ai-answer"><div className="ai-answer-title"><Bot size={18}/> SupportIQ <small>{t.response.model}</small></div><div className="ai-answer-text">{t.response.answer}</div>{t.response.sources.length>0?<div className="ai-sources"><b>Sources · {t.response.totalSources}</b>{t.response.sources.map(s=><div key={`${s.reference}-${s.documentId}-${s.chunkIndex}`}><FileText size={15}/><span><strong>{s.documentName}</strong><small>Reference {s.reference} · chunk {s.chunkIndex} · similarity {(s.similarity*100).toFixed(1)}%</small></span></div>)}</div>:<p className="ai-no-sources">No relevant sources found for this answer.</p>}</article>}{t.error&&<div className="error-box" role="alert">{t.error}{error&&retry===t.question&&<button className="text-button" onClick={()=>void send(retry)}>Retry</button>}</div>}</div>)}{pending&&<div className="ai-loading"><Bot size={18}/> Searching your Knowledge Base and preparing an answer…</div>}<div ref={end}/></main>
    <form className="ai-composer" onSubmit={submit}><textarea aria-label="Ask a question" value={question} maxLength={1000} placeholder="Ask about your Knowledge Base…" onChange={e=>setQuestion(e.target.value)} onKeyDown={key} disabled={pending}/><div><small>{question.length}/1000 · Enter to send, Shift+Enter for a new line</small><button className="btn" disabled={pending||!question.trim()}><Send size={15}/> Send</button></div>{error&&<p className="ai-error" role="alert">{error}</p>}</form>
  </section></AppShell>;
}
