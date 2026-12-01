import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AppSettings, SelectedModel } from '@shared/types'
import type { RepoInfo } from '@shared/agent'
import type { SessionUsage } from '@shared/usage'
import { ControlBar } from './ControlBar'

const repo: RepoInfo = {
  isRepo: true,
  root: '/Users/me/projects/houston',
  currentBranch: 'main',
  unborn: false,
  branches: ['main', 'develop'],
  defaultBranch: null,
  isLinkedWorktreeRoot: false,
  exists: true
}

function makeSettings(): AppSettings {
  return {
    schemaVersion: 1,
    providers: [
      {
        id: 'anthropic',
        kind: 'anthropic',
        label: 'Anthropic',
        models: [{ id: 'claude-opus', label: 'Claude Opus' }, { id: 'claude-haiku' }],
        requiresKey: true,
        hasKey: true,
        builtIn: true
      },
      {
        id: 'local',
        kind: 'openai-compatible',
        label: 'Local',
        models: [{ id: 'llama' }],
        requiresKey: true,
        hasKey: false,
        builtIn: false
      }
    ],
    selected: { providerId: 'anthropic', model: 'claude-opus' },
    approvalPolicy: 'ask',
    recentWorkspaces: []
  } as unknown as AppSettings
}

function baseProps() {
  return {
    settings: makeSettings(),
    selected: { providerId: 'anthropic', model: 'claude-opus' } as SelectedModel,
    workspace: '/Users/me/projects/houston',
    usage: null as SessionUsage | null,
    newChat: false,
    repoInfo: null as RepoInfo | null,
    worktreeMode: true,
    branchName: 'swift-otter-78dj6e',
    baseBranch: 'main',
    currentWorktree: null,
    onToggleWorktree: vi.fn(),
    onChangeBranchName: vi.fn(),
    onChangeBaseBranch: vi.fn(),
    onSelectModel: vi.fn(),
    onChangePolicy: vi.fn(),
    onChangeReasoning: vi.fn(),
    onChangeWorkspace: vi.fn(),
    onOpenSettings: vi.fn()
  }
}

describe('ControlBar', () => {
  it('reflects the current selection and lists models grouped by provider when opened', () => {
    render(<ControlBar {...baseProps()} />)

    // The trigger shows the selected model and its context window.
    const trigger = screen.getByRole('combobox', { name: /Claude Opus/ })
    expect(trigger).toHaveTextContent('Claude Opus')
    expect(trigger).toHaveTextContent('200k')

    // Options only exist once the menu is opened.
    expect(screen.queryByRole('option', { name: /claude-haiku/ })).not.toBeInTheDocument()
    fireEvent.click(trigger)

    // Labelled and unlabelled (id-only) models both appear, each annotated with its
    // context window (these synthetic ids resolve to the 200K default).
    expect(screen.getByRole('option', { name: /Claude Opus/ })).toHaveTextContent('200k')
    expect(screen.getByRole('option', { name: /claude-haiku/ })).toBeInTheDocument()
    // ...grouped by provider, with a "(no key)" hint on the keyless one.
    expect(screen.getByRole('group', { name: 'Anthropic' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Local (no key)' })).toBeInTheDocument()
  })

  it('reports the picked model via onSelectModel', () => {
    const props = baseProps()
    render(<ControlBar {...props} />)

    fireEvent.click(screen.getByRole('combobox', { name: /Claude Opus/ }))
    fireEvent.click(screen.getByRole('option', { name: /claude-haiku/ }))

    expect(props.onSelectModel).toHaveBeenCalledWith({ providerId: 'anthropic', model: 'claude-haiku' })
  })

  it('shows the folder basename and changes workspace on click', () => {
    const props = baseProps()
    render(<ControlBar {...props} />)

    const wsButton = screen.getByTitle('Change project folder')
    expect(wsButton).toHaveTextContent('houston')

    fireEvent.click(wsButton)
    expect(props.onChangeWorkspace).toHaveBeenCalledOnce()
  })

  it('opens a menu of recent folders plus Choose folder when there are recents', () => {
    const props = baseProps()
    const onOpenWorkspace = vi.fn()
    const settings = {
      ...props.settings,
      recentWorkspaces: ['/home/me/projects/houston', '/home/me/projects/site', '/home/me/work/api']
    }
    render(
      <ControlBar
        {...props}
        workspace="/home/me/projects/houston"
        settings={settings}
        onOpenWorkspace={onOpenWorkspace}
      />
    )
    const wsButton = screen.getByTitle('Change project folder')
    expect(wsButton).toHaveAttribute('aria-haspopup', 'menu')
    fireEvent.click(wsButton)
    expect(props.onChangeWorkspace).not.toHaveBeenCalled()
    const menu = screen.getByRole('menu', { name: 'Project folder' })
    // The open folder is not offered again.
    const items = within(menu).getAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual([
      'site…/me/projects/site',
      'api…/me/work/api',
      'Choose folder…'
    ])
    fireEvent.click(items[1])
    expect(onOpenWorkspace).toHaveBeenCalledWith('/home/me/work/api')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    fireEvent.click(wsButton)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Choose folder…' }))
    expect(props.onChangeWorkspace).toHaveBeenCalledOnce()
  })

  it('shows only the folder name for a Windows workspace path', () => {
    render(<ControlBar {...baseProps()} workspace={'C:\\Users\\me\\projects\\houston'} />)
    const ws = screen.getByTitle('Change project folder')
    expect(ws).toHaveTextContent(/^houston$/)
    expect(ws).toHaveAccessibleName('Project folder: houston. Change')
    expect(ws.querySelector('svg[data-icon="folder"]')).toBeInTheDocument()
  })

  it('prompts to set an API key only when the selected provider lacks one', () => {
    // Default selection (Anthropic, has key) → no warning.
    const withKey = baseProps()
    const { unmount } = render(<ControlBar {...withKey} />)
    expect(screen.queryByRole('button', { name: /Set API key/ })).not.toBeInTheDocument()
    unmount()

    // Selecting the keyless provider surfaces the warning, which opens settings.
    const noKey = baseProps()
    render(<ControlBar {...noKey} selected={{ providerId: 'local', model: 'llama' }} />)
    const warn = screen.getByRole('button', { name: /Set API key/ })
    fireEvent.click(warn)
    expect(noKey.onOpenSettings).toHaveBeenCalledOnce()
  })

  it('disables the reasoning control for a model without a reasoning mode', () => {
    const withReasoning = makeSettings()
    withReasoning.providers[0].models = [{ id: 'm1', label: 'M1', caps: { reasoning: true } }]
    render(
      <ControlBar
        {...baseProps()}
        settings={withReasoning}
        selected={{ providerId: 'anthropic', model: 'm1' }}
      />
    )
    expect(screen.getByRole('combobox', { name: 'Reasoning effort' })).toBeEnabled()

    const noReasoning = makeSettings()
    noReasoning.providers[0].models = [{ id: 'm2', label: 'M2', caps: { reasoning: false } }]
    render(
      <ControlBar
        {...baseProps()}
        settings={noReasoning}
        selected={{ providerId: 'anthropic', model: 'm2' }}
      />
    )
    expect(screen.getAllByRole('combobox', { name: 'Reasoning effort' })[1]).toBeDisabled()
  })

  it('hides the worktree editor unless it is a new chat in a git repo', () => {
    // Existing chat → no editor.
    const { unmount } = render(<ControlBar {...baseProps()} newChat={false} repoInfo={repo} />)
    expect(screen.queryByLabelText('New branch name')).not.toBeInTheDocument()
    unmount()

    // New chat but not a repo → no editor.
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={{ ...repo, isRepo: false }} />)
    expect(screen.queryByLabelText('New branch name')).not.toBeInTheDocument()
  })

  it('shows the branch name + base controls for a new chat in a repo, defaulting worktree on', () => {
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} worktreeMode={true} />)
    expect((screen.getByLabelText('New branch name') as HTMLInputElement).value).toBe(
      'swift-otter-78dj6e'
    )
    expect((screen.getByLabelText('Base branch') as HTMLSelectElement).value).toBe('main')
  })

  it('lists base branches without a "from" prefix', () => {
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} worktreeMode={true} />)
    expect(screen.getByRole('option', { name: 'main (current)' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'develop' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /^from / })).not.toBeInTheDocument()
  })

  it('shows the base picker before the New worktree toggle', () => {
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} worktreeMode={true} />)
    const base = screen.getByLabelText('Base branch')
    const toggle = screen.getByText('New worktree')
    // DOCUMENT_POSITION_FOLLOWING (4) means `toggle` comes after `base`.
    expect(base.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('labels the folder control with the repo name, not the worktree directory', () => {
    // New chat started from inside a worktree: workspace is the worktree path, but
    // repoInfo.root points at the main repo — the control should show the repo.
    render(
      <ControlBar
        {...baseProps()}
        workspace="/Users/me/projects/houston/.houston/worktrees/feat-x"
        newChat={true}
        repoInfo={{ ...repo, root: '/Users/me/projects/myrepo' }}
      />
    )
    expect(screen.getByTitle('Change project folder')).toHaveTextContent('myrepo')
  })

  it('labels the folder control from the worktree repoRoot for an existing worktree chat', () => {
    render(
      <ControlBar
        {...baseProps()}
        workspace="/Users/me/projects/houston/.houston/worktrees/feat-x"
        newChat={false}
        currentWorktree={{
          path: '/Users/me/projects/houston/.houston/worktrees/feat-x',
          branch: 'houston/feat',
          repoRoot: '/Users/me/projects/houston'
        }}
      />
    )
    expect(screen.getByTitle('Change project folder')).toHaveTextContent('houston')
  })

  it('hides the branch fields when the worktree toggle is off', () => {
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} worktreeMode={false} />)
    expect(screen.queryByLabelText('New branch name')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Base branch')).not.toBeInTheDocument()
    // The toggle itself is still present so the user can turn it back on.
    expect(screen.getByText('New worktree')).toBeInTheDocument()
  })

  it('groups the New worktree toggle and its branch name in one box', () => {
    const { rerender } = render(
      <ControlBar {...baseProps()} newChat={true} repoInfo={repo} worktreeMode={true} />
    )
    const group = screen.getByRole('group', { name: 'New worktree' })
    expect(within(group).getByRole('checkbox')).toBeChecked()
    expect(within(group).getByLabelText('New branch name')).toBeInTheDocument()
    // The base picker stays outside: it applies with or without a worktree.
    expect(within(group).queryByLabelText('Base branch')).not.toBeInTheDocument()
    rerender(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} worktreeMode={false} />)
    const off = screen.getByRole('group', { name: 'New worktree' })
    expect(within(off).getByRole('checkbox')).not.toBeChecked()
    expect(within(off).queryByLabelText('New branch name')).not.toBeInTheDocument()
  })

  it('shows the current branch (read-only) when the worktree toggle is off', () => {
    // Without a worktree the chat works on the repo's current branch — make that
    // obvious so the user knows which branch will be touched.
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} worktreeMode={false} />)
    expect(screen.getByText('main')).toBeInTheDocument()
  })

  it('offers no worktree in a fresh repo with no commits anywhere, labeling the branch', () => {
    const fresh: RepoInfo = { ...repo, currentBranch: 'main', unborn: true, branches: [] }
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={fresh} worktreeMode={true} />)
    expect(screen.queryByText('New worktree')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Base branch')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('New branch name')).not.toBeInTheDocument()
    expect(screen.getByText('main (no commits yet)')).toBeInTheDocument()
  })

  it('never lists an unborn current branch as a base', () => {
    const unborn: RepoInfo = { ...repo, currentBranch: 'main', unborn: true, branches: ['lucid'] }
    render(
      <ControlBar
        {...baseProps()}
        newChat={true}
        repoInfo={unborn}
        worktreeMode={true}
        baseBranch="lucid"
      />
    )
    expect(screen.getByText('New worktree')).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /main/ })).not.toBeInTheDocument()
    expect((screen.getByLabelText('Base branch') as HTMLSelectElement).value).toBe('lucid')
  })

  it('lists detached HEAD as the empty-base option so the select shows what is sent', () => {
    const detached: RepoInfo = { ...repo, currentBranch: null }
    render(
      <ControlBar {...baseProps()} newChat={true} repoInfo={detached} worktreeMode={true} baseBranch="" />
    )
    expect((screen.getByLabelText('Base branch') as HTMLSelectElement).value).toBe('')
    expect(screen.getByRole('option', { name: 'HEAD (detached)' })).toBeInTheDocument()
  })

  it('reports branch edits and base selection', () => {
    const props = baseProps()
    render(<ControlBar {...props} newChat={true} repoInfo={repo} />)
    fireEvent.change(screen.getByLabelText('New branch name'), { target: { value: 'feature/x' } })
    expect(props.onChangeBranchName).toHaveBeenCalledWith('feature/x')
    fireEvent.change(screen.getByLabelText('Base branch'), { target: { value: 'develop' } })
    expect(props.onChangeBaseBranch).toHaveBeenCalledWith('develop')
  })

  it('flags an invalid branch name on the input', () => {
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} branchName="--bad" />)
    expect(screen.getByLabelText('New branch name')).toHaveAttribute('aria-invalid', 'true')
  })

  it('says what is wrong with the branch name in words, tied to the field', () => {
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} branchName="main" />)
    const note = screen.getByText('New worktree: Branch “main” already exists.')
    expect(screen.getByLabelText('New branch name')).toHaveAttribute('aria-describedby', note.id)
  })

  it('shows no branch note for a valid name', () => {
    render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} branchName="feature/x" />)
    expect(screen.queryByText(/^New worktree:/)).toBeNull()
    expect(screen.getByLabelText('New branch name')).not.toHaveAttribute('aria-describedby')
  })

  it('shows a read-only branch badge for an existing worktree chat', () => {
    render(
      <ControlBar
        {...baseProps()}
        newChat={false}
        currentWorktree={{ path: '/wt', branch: 'houston/feat', repoRoot: '/repo' }}
      />
    )
    expect(screen.getByText('houston/feat')).toBeInTheDocument()
  })

  it('keeps a long branch name on one line, truncated, with the full name on hover', () => {
    const branch = 'houston/mini-hello-world-file-824a89'
    render(
      <ControlBar {...baseProps()} newChat={false} currentWorktree={{ path: '/wt', branch, repoRoot: '/repo' }} />
    )
    const text = screen.getByText(branch)
    expect(text).toHaveClass('control__text')
    expect(text.parentElement).toHaveAttribute('title', expect.stringContaining(branch))
  })

  it('surfaces token usage only when there are tokens', () => {
    const { unmount } = render(<ControlBar {...baseProps()} usage={null} />)
    expect(screen.queryByTitle(/Output this conversation/)).not.toBeInTheDocument()
    unmount()

    render(<ControlBar {...baseProps()} usage={{ context: 1000, output: 200, cost: 0.02 }} />)
    expect(screen.getByTitle(/Output this conversation/)).toBeInTheDocument()
  })
})

describe('ControlBar reasoning control', () => {
  function withModel(model: string) {
    const props = baseProps()
    props.settings.providers[0].models = [{ id: model }]
    props.selected = { providerId: 'anthropic', model }
    return props
  }

  it('labels off as minimal on a Claude model that always reasons', () => {
    render(<ControlBar {...withModel('claude-opus-5-5')} />)
    const picker = screen.getByRole('combobox', { name: 'Reasoning effort' })
    expect(picker.getAttribute('title')).toMatch(/always reasons/)
    fireEvent.click(picker)
    const list = screen.getByRole('listbox', { name: 'Reasoning effort' })
    expect(within(list).getByRole('option', { name: /^Think: minimal/ })).toBeInTheDocument()
    expect(within(list).queryByRole('option', { name: /^Think: off/ })).toBeNull()
  })

  it('keeps "Think: off" on a model that can stop reasoning', () => {
    render(<ControlBar {...withModel('claude-opus-4-8')} />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Reasoning effort' }))
    const list = screen.getByRole('listbox', { name: 'Reasoning effort' })
    expect(within(list).getByRole('option', { name: /^Think: off/ })).toBeInTheDocument()
  })

  it('offers "Use for new chats" only when given the action, and calls it', () => {
    const { rerender } = render(<ControlBar {...baseProps()} />)
    expect(screen.queryByRole('button', { name: 'Use for new chats' })).not.toBeInTheDocument()
    const onMakeDefault = vi.fn()
    rerender(<ControlBar {...baseProps()} onMakeDefault={onMakeDefault} />)
    fireEvent.click(screen.getByRole('button', { name: 'Use for new chats' }))
    expect(onMakeDefault).toHaveBeenCalledTimes(1)
  })

  it('says whether the reasoning and approval controls change this chat or new chats', () => {
    const { rerender } = render(<ControlBar {...baseProps()} />)
    expect(screen.getByRole('combobox', { name: 'Approval mode' })).toHaveAttribute(
      'title',
      expect.stringContaining('(this chat only)')
    )
    rerender(<ControlBar {...baseProps()} newChat />)
    expect(screen.getByRole('combobox', { name: 'Approval mode' })).toHaveAttribute(
      'title',
      expect.stringContaining('(for new chats)')
    )
    // A model with a reasoning mode, so the control is live and carries the scope too.
    rerender(<ControlBar {...withModel('claude-opus-4-8')} newChat />)
    expect(screen.getByRole('combobox', { name: 'Reasoning effort' })).toHaveAttribute(
      'title',
      expect.stringContaining('(for new chats)')
    )
  })
})

describe('ControlBar mode and effort pickers', () => {
  it('explains every approval mode in the menu and reports the one picked', () => {
    const props = baseProps()
    render(<ControlBar {...props} />)
    const picker = screen.getByRole('combobox', { name: 'Approval mode' })
    expect(picker).toHaveTextContent('Ask every time')
    fireEvent.click(picker)
    const list = screen.getByRole('listbox', { name: 'Approval mode' })
    const options = within(list).getAllByRole('option')
    expect(options).toHaveLength(4)
    expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('Ask every time')
    expect(list).toHaveTextContent('nothing is written or run')
    expect(list).toHaveTextContent('still confined to the workspace sandbox')
    fireEvent.click(within(list).getByRole('option', { name: /^Full auto/ }))
    expect(props.onChangePolicy).toHaveBeenCalledWith('full-auto')
    expect(screen.queryByRole('listbox', { name: 'Approval mode' })).toBeNull()
  })

  it('explains each effort level and reports the one picked', () => {
    const props = baseProps()
    props.settings.providers[0].models = [{ id: 'claude-opus-4-8' }]
    props.selected = { providerId: 'anthropic', model: 'claude-opus-4-8' }
    render(<ControlBar {...props} />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Reasoning effort' }))
    const list = screen.getByRole('listbox', { name: 'Reasoning effort' })
    expect(within(list).getAllByRole('option')).toHaveLength(5)
    expect(list).toHaveTextContent('Fastest and cheapest')
    fireEvent.click(within(list).getByRole('option', { name: /^Think: low/ }))
    expect(props.onChangeReasoning).toHaveBeenCalledWith('low')
  })

  it('shows whether shell commands are sandboxed, and nothing until that is known', () => {
    const { rerender } = render(<ControlBar {...baseProps()} />)
    expect(screen.queryByRole('status')).toBeNull()
    rerender(<ControlBar {...baseProps()} sandbox={{ backend: 'seatbelt', enforced: true }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Sandboxed')
    expect(screen.getByRole('status').getAttribute('title')).toMatch(/seatbelt/)
    rerender(<ControlBar {...baseProps()} sandbox={{ backend: 'none', enforced: false }} />)
    expect(screen.getByRole('status')).toHaveTextContent('No sandbox')
    expect(screen.getByRole('status').getAttribute('title')).toMatch(/asks before running/)
    rerender(
      <ControlBar
        {...baseProps()}
        sandbox={{
          backend: 'unsandboxed',
          enforced: false,
          reason: { cause: 'apparmor-userns', summary: 'AppArmor blocks user namespaces', fix: 'add a profile for bwrap' }
        }}
      />
    )
    const title = screen.getByRole('status').getAttribute('title')
    expect(title).toContain('AppArmor blocks user namespaces')
    expect(title).toContain('To fix it, add a profile for bwrap.')
    expect(title).toMatch(/asks before running/)
  })
})

describe('ControlBar worktree explanation', () => {
  it('explains a new worktree until the user has chosen, and only while it is on', () => {
    const props = { ...baseProps(), newChat: true, repoInfo: repo, worktreeMode: true }
    const { rerender } = render(<ControlBar {...props} />)
    expect(screen.getByRole('note')).toHaveTextContent('its own branch in a separate folder')
    rerender(<ControlBar {...props} worktreeMode={false} />)
    expect(screen.queryByRole('note')).toBeNull()
    rerender(<ControlBar {...props} settings={{ ...props.settings, newChatWorktree: true }} />)
    expect(screen.queryByRole('note')).toBeNull()
    rerender(<ControlBar {...props} newChat={false} />)
    expect(screen.queryByRole('note')).toBeNull()
  })
})

describe('ControlBar rows', () => {
  const groups = (container: HTMLElement): HTMLElement[] => [
    ...container.querySelectorAll<HTMLElement>('.control-bar > .control-bar__group')
  ]

  it('groups where the chat runs apart from how it runs, with no forced row break', () => {
    const { container } = render(<ControlBar {...baseProps()} newChat={true} repoInfo={repo} worktreeMode={true} />)
    expect(container.querySelector('.control-bar__break')).toBeNull()
    const [where, how] = groups(container)
    expect(within(where).getByLabelText(/Project folder/)).toBeInTheDocument()
    expect(within(where).getByRole('group', { name: 'New worktree' })).toBeInTheDocument()
    expect(within(how).getByRole('combobox', { name: 'Reasoning effort' })).toBeInTheDocument()
    expect(within(how).getByRole('combobox', { name: 'Approval mode' })).toBeInTheDocument()
    expect(within(where).queryByRole('combobox', { name: 'Approval mode' })).toBeNull()
  })

  it('uses the same two groups in an open chat', () => {
    const { container } = render(<ControlBar {...baseProps()} newChat={false} repoInfo={repo} />)
    expect(groups(container)).toHaveLength(2)
    expect(container.querySelector('.control-bar__break')).toBeNull()
  })
})
