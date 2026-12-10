<script lang="ts">
  import Contact from '../../../../modules/cms/templates/Contact.svelte';
  import type { TemplateProps } from '../../../theme-kit/src/index';
  import { contactCopy } from '../../src/contact-copy';

  export let props: TemplateProps;
</script>

<Contact {props} copy={contactCopy(props.locale)} />
