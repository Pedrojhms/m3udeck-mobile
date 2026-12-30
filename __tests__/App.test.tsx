import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import App from '../App';

it('renders the bootstrap screen', () => {
  let tree: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(<App />);
  });
  expect(tree!.toJSON()).toBeTruthy();
});