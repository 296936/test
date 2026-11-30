window.VCardDesigns.register('show', {
  id:'s', label:'Шоурум', showScenario:true,
  icon:'<path d="M3 4h18v16H3zM7 4v16M17 4v16M3 9h4m-4 6h4m10-6h4m-4 6h4M7 14l3-3 3 3 2-2 2 2"/>',
  create() {
    return {
      render: () => false,
      deactivate() {},
    };
  },
});
