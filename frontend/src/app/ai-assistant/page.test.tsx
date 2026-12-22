import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AiAssistantPage from './page';

const mocks = vi.hoisted(() => ({ answer: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ session: { accessToken: 'test', user: { id: 'u', email: 'user@test', firstName: 'Test', lastName: 'User' }, organization: { id: 'o', name: 'Test', slug: 'test' }, role: 'OWNER' }, loading: false }) }));
vi.mock('@/components/layout/app-shell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/lib/api', () => ({ api: { answerKnowledgeQuestion: mocks.answer } }));
const answer = { question: 'What is covered?', answer: 'The document covers support procedures.', sources: [{ reference: 'S1', documentId: 'd1', documentName: 'IT24102031.pdf', articleId: null, articleTitle: null, chunkIndex: 2, similarity: 0.82 }], totalSources: 1, model: 'qwen2.5:1.5b' };

describe('AI Assistant chat', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.answer.mockResolvedValue(answer); });
  it('shows the welcome and three distinct prompt cards that populate the composer', async () => {
    render(<AiAssistantPage/>);
    expect(screen.getByText('How can I help you today?')).toBeInTheDocument();
    expect(screen.getAllByRole('button').filter(button => button.textContent?.includes('Knowledge Base') || button.textContent?.includes('uploaded documents') || button.textContent?.includes('particular topic'))).toHaveLength(3);
    await userEvent.setup().click(screen.getByRole('button', { name: /Summarize the information/ }));
    expect(screen.getByRole('textbox', { name: 'Ask a question' })).toHaveValue('Summarize the information available in my Knowledge Base.');
  });
  it('submits and renders the real shaped response and source fields', async () => {
    render(<AiAssistantPage/>); const user = userEvent.setup(); const input = screen.getByRole('textbox', { name: 'Ask a question' });
    await user.type(input, 'What is covered?'); await user.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText('The document covers support procedures.')).toBeInTheDocument();
    expect(screen.getByText('IT24102031.pdf')).toBeInTheDocument(); expect(screen.getByText(/Reference S1 · chunk 2 · similarity 82.0%/)).toBeInTheDocument();
    expect(mocks.answer).toHaveBeenCalledWith({ question: 'What is covered?', topK: 5 });
  });
  it('shows loading, prevents duplicate submit, and releases the lock after failure', async () => {
    let reject!: (reason: Error) => void; mocks.answer.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    render(<AiAssistantPage/>); const user = userEvent.setup(); const input = screen.getByRole('textbox', { name: 'Ask a question' });
    await user.type(input, 'Question'); const send = screen.getByRole('button', { name: /Send/ }); await user.click(send);
    expect(await screen.findByText(/preparing an answer/)).toBeInTheDocument(); expect(send).toBeDisabled();
    reject(new Error('Service unavailable')); expect(await screen.findByText('Service unavailable')).toBeInTheDocument();
    expect(send).toBeEnabled(); await user.click(send); await waitFor(() => expect(mocks.answer).toHaveBeenCalledTimes(2));
  });
  it('submits on Enter while Shift+Enter leaves a newline in the input', async () => {
    render(<AiAssistantPage/>); const user = userEvent.setup(); const input = screen.getByRole('textbox', { name: 'Ask a question' });
    await user.type(input, 'first{shift>}{enter}{/shift}second'); expect(input).toHaveValue('first\nsecond');
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' }); await waitFor(() => expect(mocks.answer).toHaveBeenCalledWith({ question: 'first\nsecond', topK: 5 }));
  });
});
