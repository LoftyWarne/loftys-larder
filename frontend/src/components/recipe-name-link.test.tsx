import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: (props: {
    children: React.ReactNode;
    to?: string;
    params?: Record<string, string>;
    search?: { servings?: number };
    onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  }): React.ReactElement => {
    const path = props.to?.replace('$recipeId', props.params?.recipeId ?? '');
    const query =
      props.search?.servings === undefined
        ? ''
        : `?servings=${String(props.search.servings)}`;
    return (
      <a href={`${path ?? ''}${query}`} onClick={props.onClick}>
        {props.children}
      </a>
    );
  },
}));

import { RecipePreviewContext } from '@/lib/recipe-preview.ts';

import { RecipeNameLink } from './recipe-name-link.tsx';

function renderLink(prepared: number, isDeleted = false): void {
  render(
    <RecipeNameLink
      item={{ recipeId: 10, recipeName: 'Tomato pasta', isDeleted, prepared }}
    />,
  );
}

describe('RecipeNameLink', () => {
  it('opens a dish being cooked at the portions prepared', () => {
    renderLink(6);
    expect(screen.getByRole('link', { name: 'Tomato pasta' })).toHaveAttribute(
      'href',
      '/recipes/10?servings=6',
    );
  });

  it("opens a dish that's only eaten here at the recipe's own servings", () => {
    renderLink(0);
    expect(screen.getByRole('link', { name: 'Tomato pasta' })).toHaveAttribute(
      'href',
      '/recipes/10',
    );
  });

  it('leaves out a portion count above what the recipe page can show', () => {
    renderLink(51);
    expect(screen.getByRole('link', { name: 'Tomato pasta' })).toHaveAttribute(
      'href',
      '/recipes/10',
    );
  });

  it('does not link a deleted recipe', () => {
    renderLink(4, true);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('(deleted)')).toBeInTheDocument();
  });

  describe('where leaving would lose work', () => {
    function renderWithPreview(openPreview: () => void): void {
      render(
        <RecipePreviewContext.Provider value={openPreview}>
          <RecipeNameLink
            item={{
              recipeId: 10,
              recipeName: 'Tomato pasta',
              isDeleted: false,
              prepared: 6,
            }}
          />
        </RecipePreviewContext.Provider>,
      );
    }

    it('opens a preview at the portions prepared instead of navigating', () => {
      const openPreview = vi.fn();
      renderWithPreview(openPreview);
      const link = screen.getByRole('link', { name: 'Tomato pasta' });
      const notCancelled = fireEvent.click(link);
      expect(notCancelled).toBe(false);
      expect(openPreview).toHaveBeenCalledWith({
        recipeId: 10,
        recipeName: 'Tomato pasta',
        servings: 6,
      });
      expect(link).toHaveAttribute('href', '/recipes/10?servings=6');
    });

    it('leaves a modified click to the browser, to open a new tab', () => {
      const openPreview = vi.fn();
      renderWithPreview(openPreview);
      // Seen after React's handlers; cancelled there only because jsdom
      // can't open a tab.
      let preventedByLink: boolean | undefined;
      window.addEventListener(
        'click',
        (event) => {
          preventedByLink = event.defaultPrevented;
          event.preventDefault();
        },
        { once: true },
      );
      fireEvent.click(screen.getByRole('link', { name: 'Tomato pasta' }), {
        metaKey: true,
      });
      expect(preventedByLink).toBe(false);
      expect(openPreview).not.toHaveBeenCalled();
    });
  });
});
