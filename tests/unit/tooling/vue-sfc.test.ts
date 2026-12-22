import { mount } from '@vue/test-utils';
import { expect, test } from 'vitest';
import Probe from '../../fixtures/shared/Probe.vue';

test('compiles a real TypeScript SFC and updates DOM and emitted payload after a click', async () => {
  const wrapper = mount(Probe, { props: { initial: 4 } });
  try {
    expect(wrapper.get('[role="status"]').text()).toBe('Count: 4');
    await wrapper.get('button').trigger('click');
    expect(wrapper.get('[role="status"]').text()).toBe('Count: 5');
    expect(wrapper.emitted('change')).toEqual([[5]]);
  } finally {
    wrapper.unmount();
  }
});
